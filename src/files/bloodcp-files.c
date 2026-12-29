/*
 * bloodcp-files: privileged filesystem helper for the BloodCP Files module.
 *
 * Runs in unconfined_service_t (via bloodcp_helper_exec_t) because the
 * confined bloodcp-web service cannot browse arbitrary filesystem paths.
 * All paths are resolved relative to a canonicalized parent directory; the
 * helper never uses a shell.
 *
 * Commands:
 *   list <path>                  list a directory as JSON
 *   read <path>                  read a regular file as base64 JSON (max 4 MiB)
 *   read-range <path> <off> <len> stream a byte range of a regular file
 *   write <path> <exclusive>     write stdin bytes to a regular file (max 4 MiB)
 *   upload-begin <path>          create a fresh hidden upload temp file
 *   append <path>                append all stdin bytes to an existing temp file
 *   commit-upload <temp> <path> <exclusive>
 *                                atomically move a finished upload into place
 *   mkdir <path>                 create one directory (parent must exist)
 *   rename <old_path> <new_path> rename without overwriting the destination
 *   delete <path>                delete a file/symlink or a directory recursively
 */
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <grp.h>
#include <limits.h>
#include <pwd.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <time.h>
#include <unistd.h>

#define MAX_FILE_BYTES (4u * 1024u * 1024u)

static void die(const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    vfprintf(stderr, fmt, ap);
    va_end(ap);
    fputc('\n', stderr);
    exit(1);
}

static void json_string(const char *s) {
    fputc('"', stdout);
    for (const unsigned char *p = (const unsigned char *)s; *p; p++) {
        unsigned char c = *p;
        if (c == '"') fputs("\\\"", stdout);
        else if (c == '\\') fputs("\\\\", stdout);
        else if (c == '\n') fputs("\\n", stdout);
        else if (c == '\r') fputs("\\r", stdout);
        else if (c == '\t') fputs("\\t", stdout);
        else if (c == '\b') fputs("\\b", stdout);
        else if (c == '\f') fputs("\\f", stdout);
        else if (c < 0x20) printf("\\u%04x", (unsigned)c);
        else fputc((int)c, stdout);
    }
    fputc('"', stdout);
}

static char *xstrdup(const char *s) {
    char *r = strdup(s);
    if (!r) die("out of memory");
    return r;
}

/* Resolve a path that may not exist yet: canonicalize its parent directory
 * and append the final component unchanged. */
static void resolve_entry(const char *path, char out[PATH_MAX]) {
    if (!path || path[0] != '/') die("path must be absolute");
    size_t len = strlen(path);
    if (len == 0 || len >= PATH_MAX) die("path is too long");
    if (path[len - 1] == '/') die("path must name an entry");
    const char *slash = strrchr(path, '/');
    if (!slash) die("path must be absolute");
    const char *base = slash + 1;
    if (*base == '\0' || strcmp(base, ".") == 0 || strcmp(base, "..") == 0) {
        die("invalid entry name");
    }
    char parent[PATH_MAX];
    size_t plen = (size_t)(slash - path);
    if (plen == 0) {
        strcpy(parent, "/");
    } else {
        if (plen >= sizeof(parent)) die("path is too long");
        memcpy(parent, path, plen);
        parent[plen] = '\0';
    }
    char resolved[PATH_MAX];
    if (realpath(parent, resolved) == NULL) {
        die("cannot resolve %s: %s", parent, strerror(errno));
    }
    int n;
    if (strcmp(resolved, "/") == 0) n = snprintf(out, PATH_MAX, "/%s", base);
    else n = snprintf(out, PATH_MAX, "%s/%s", resolved, base);
    if (n < 0 || (size_t)n >= PATH_MAX) die("path is too long");
}

static void resolve_follow(const char *path, char out[PATH_MAX]) {
    if (!path || path[0] != '/') die("path must be absolute");
    if (realpath(path, out) == NULL) {
        die("cannot open %s: %s", path, strerror(errno));
    }
}

static char *base64_encode(const unsigned char *in, size_t len) {
    static const char tbl[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    size_t out_len = ((len + 2u) / 3u) * 4u;
    char *out = malloc(out_len + 1u);
    if (!out) die("out of memory");
    size_t j = 0;
    for (size_t i = 0; i < len; i += 3u) {
        uint32_t v = ((uint32_t)in[i]) << 16;
        if (i + 1u < len) v |= ((uint32_t)in[i + 1u]) << 8;
        if (i + 2u < len) v |= (uint32_t)in[i + 2u];
        out[j++] = tbl[(v >> 18) & 63u];
        out[j++] = tbl[(v >> 12) & 63u];
        out[j++] = (i + 1u < len) ? tbl[(v >> 6) & 63u] : '=';
        out[j++] = (i + 2u < len) ? tbl[v & 63u] : '=';
    }
    out[j] = '\0';
    return out;
}

static unsigned char *read_stdin_all(size_t *out_len) {
    size_t cap = 65536u;
    size_t len = 0;
    unsigned char *buf = malloc(cap);
    if (!buf) die("out of memory");
    for (;;) {
        if (len == cap) {
            if (cap >= MAX_FILE_BYTES + 1u) die("file is too large (max 4 MiB)");
            cap *= 2u;
            if (cap > MAX_FILE_BYTES + 1u) cap = MAX_FILE_BYTES + 1u;
            buf = realloc(buf, cap);
            if (!buf) die("out of memory");
        }
        ssize_t n = read(STDIN_FILENO, buf + len, cap - len);
        if (n < 0) {
            if (errno == EINTR) continue;
            die("cannot read stdin: %s", strerror(errno));
        }
        if (n == 0) break;
        len += (size_t)n;
        if (len > MAX_FILE_BYTES) die("file is too large (max 4 MiB)");
    }
    *out_len = len;
    return buf;
}

static void write_all_fd(int fd, const unsigned char *buf, size_t len) {
    size_t off = 0;
    while (off < len) {
        ssize_t n = write(fd, buf + off, len - off);
        if (n < 0) {
            if (errno == EINTR) continue;
            die("write failed: %s", strerror(errno));
        }
        off += (size_t)n;
    }
}

struct dir_item {
    char *name;
    char type[8];
    unsigned long long size;
    unsigned mode;
    long long mtime;
    char owner[64];
    char group[64];
};

static int cmp_items(const void *a, const void *b) {
    const struct dir_item *x = a;
    const struct dir_item *y = b;
    int dx = strcmp(x->type, "dir") == 0;
    int dy = strcmp(y->type, "dir") == 0;
    if (dx != dy) return dy - dx;
    return strcmp(x->name, y->name);
}

static void cmd_list(const char *arg) {
    char dir[PATH_MAX];
    resolve_follow(arg, dir);
    struct stat st;
    if (stat(dir, &st) != 0) die("cannot stat %s: %s", arg, strerror(errno));
    if (!S_ISDIR(st.st_mode)) die("not a directory: %s", arg);
    DIR *d = opendir(dir);
    if (!d) die("cannot open directory %s: %s", arg, strerror(errno));
    struct dir_item *items = NULL;
    size_t count = 0, cap = 0;
    struct dirent *de;
    while ((de = readdir(d)) != NULL) {
        if (strcmp(de->d_name, ".") == 0 || strcmp(de->d_name, "..") == 0) continue;
        if (count == cap) {
            cap = cap ? cap * 2u : 64u;
            items = realloc(items, cap * sizeof(*items));
            if (!items) {
                closedir(d);
                die("out of memory");
            }
        }
        char full[PATH_MAX];
        int n = snprintf(full, sizeof(full), "%s/%s", strcmp(dir, "/") == 0 ? "" : dir, de->d_name);
        if (n < 0 || (size_t)n >= sizeof(full)) continue;
        struct stat est;
        memset(&est, 0, sizeof(est));
        if (lstat(full, &est) != 0) continue;
        struct dir_item *it = &items[count];
        memset(it, 0, sizeof(*it));
        it->name = xstrdup(de->d_name);
        if (S_ISDIR(est.st_mode)) strcpy(it->type, "dir");
        else if (S_ISLNK(est.st_mode)) strcpy(it->type, "symlink");
        else if (S_ISREG(est.st_mode)) strcpy(it->type, "file");
        else strcpy(it->type, "other");
        it->size = (unsigned long long)est.st_size;
        it->mode = (unsigned)(est.st_mode & 07777);
        it->mtime = (long long)est.st_mtime;
        struct passwd *pw = getpwuid(est.st_uid);
        struct group *gr = getgrgid(est.st_gid);
        if (pw && pw->pw_name) snprintf(it->owner, sizeof(it->owner), "%s", pw->pw_name);
        else snprintf(it->owner, sizeof(it->owner), "%u", (unsigned)est.st_uid);
        if (gr && gr->gr_name) snprintf(it->group, sizeof(it->group), "%s", gr->gr_name);
        else snprintf(it->group, sizeof(it->group), "%u", (unsigned)est.st_gid);
        count++;
    }
    closedir(d);
    qsort(items, count, sizeof(*items), cmp_items);

    char parent[PATH_MAX];
    if (strcmp(dir, "/") == 0) {
        strcpy(parent, "/");
    } else {
        strcpy(parent, dir);
        char *slash = strrchr(parent, '/');
        if (slash == parent) slash[1] = '\0';
        else if (slash) *slash = '\0';
        else strcpy(parent, "/");
    }

    fputs("{\"path\":", stdout);
    json_string(dir);
    fputs(",\"parent\":", stdout);
    json_string(parent);
    fputs(",\"entries\":[", stdout);
    for (size_t i = 0; i < count; i++) {
        if (i) fputc(',', stdout);
        fputs("{\"name\":", stdout);
        json_string(items[i].name);
        printf(",\"type\":\"%s\",\"size\":%llu,\"mode\":\"%04o\",\"mtime\":%lld,\"owner\":",
               items[i].type, items[i].size, items[i].mode, items[i].mtime);
        json_string(items[i].owner);
        fputs(",\"group\":", stdout);
        json_string(items[i].group);
        fputc('}', stdout);
        free(items[i].name);
    }
    fputs("]}\n", stdout);
    free(items);
}

static void cmd_read(const char *arg) {
    char path[PATH_MAX];
    resolve_follow(arg, path);
    struct stat st;
    if (stat(path, &st) != 0) die("cannot stat %s: %s", arg, strerror(errno));
    if (!S_ISREG(st.st_mode)) die("not a regular file: %s", arg);
    if (st.st_size > (off_t)MAX_FILE_BYTES) die("file is too large (max 4 MiB)");
    int fd = open(path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0) die("cannot read %s: %s", arg, strerror(errno));
    size_t cap = st.st_size > 0 ? (size_t)st.st_size : 1u;
    size_t len = 0;
    unsigned char *buf = malloc(cap);
    if (!buf) {
        close(fd);
        die("out of memory");
    }
    for (;;) {
        if (len == cap) {
            if (cap >= MAX_FILE_BYTES + 1u) {
                close(fd);
                free(buf);
                die("file is too large (max 4 MiB)");
            }
            cap *= 2u;
            if (cap > MAX_FILE_BYTES + 1u) cap = MAX_FILE_BYTES + 1u;
            buf = realloc(buf, cap);
            if (!buf) {
                close(fd);
                die("out of memory");
            }
        }
        ssize_t n = read(fd, buf + len, cap - len);
        if (n < 0) {
            if (errno == EINTR) continue;
            close(fd);
            free(buf);
            die("read failed: %s", strerror(errno));
        }
        if (n == 0) break;
        len += (size_t)n;
        if (len > MAX_FILE_BYTES) {
            close(fd);
            free(buf);
            die("file is too large (max 4 MiB)");
        }
    }
    close(fd);
    bool binary = false;
    for (size_t i = 0; i < len; i++) {
        if (buf[i] == 0) {
            binary = true;
            break;
        }
    }
    char *b64 = base64_encode(buf, len);
    free(buf);
    fputs("{\"path\":", stdout);
    json_string(path);
    printf(",\"size\":%zu,\"mtime\":%lld,\"binary\":%s,\"content_b64\":", len,
           (long long)st.st_mtime, binary ? "true" : "false");
    json_string(b64);
    fputs("}\n", stdout);
    free(b64);
}

static void cmd_read_range(const char *arg, const char *off_arg, const char *len_arg) {
    char path[PATH_MAX];
    resolve_follow(arg, path);
    struct stat st;
    if (stat(path, &st) != 0) die("cannot stat %s: %s", arg, strerror(errno));
    if (!S_ISREG(st.st_mode)) die("not a regular file: %s", arg);
    char *end = NULL;
    unsigned long long off = strtoull(off_arg, &end, 10);
    if (!end || *end) die("invalid offset");
    unsigned long long want = strtoull(len_arg, &end, 10);
    if (!end || *end) die("invalid length");
    if (want > 32u * 1024u * 1024u) die("range too large");
    if ((unsigned long long)st.st_size <= off) return;
    unsigned long long avail = (unsigned long long)st.st_size - off;
    if (want > avail) want = avail;
    int fd = open(path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0) die("cannot read %s: %s", arg, strerror(errno));
    if (lseek(fd, (off_t)off, SEEK_SET) < 0) {
        close(fd);
        die("cannot seek %s: %s", arg, strerror(errno));
    }
    unsigned char buf[65536];
    unsigned long long left = want;
    while (left > 0) {
        size_t chunk = left > sizeof(buf) ? sizeof(buf) : (size_t)left;
        ssize_t n = read(fd, buf, chunk);
        if (n < 0) {
            if (errno == EINTR) continue;
            close(fd);
            die("read failed: %s", strerror(errno));
        }
        if (n == 0) break;
        write_all_fd(STDOUT_FILENO, buf, (size_t)n);
        left -= (unsigned long long)n;
    }
    close(fd);
}

static void cmd_upload_begin(const char *arg) {
    char full[PATH_MAX];
    resolve_entry(arg, full);
    int fd = open(full, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0644);
    if (fd < 0) die("cannot create upload temp %s: %s", arg, strerror(errno));
    close(fd);
    fputs("{\"ok\":true,\"path\":", stdout);
    json_string(full);
    fputs("}\n", stdout);
}

static void cmd_append(const char *arg) {
    char full[PATH_MAX];
    resolve_entry(arg, full);
    struct stat st;
    if (lstat(full, &st) != 0) die("upload temp is missing: %s", strerror(errno));
    if (!S_ISREG(st.st_mode)) die("upload temp is not a regular file");
    int fd = open(full, O_WRONLY | O_APPEND | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0) die("cannot open upload temp %s: %s", arg, strerror(errno));
    unsigned char buf[65536];
    unsigned long long total = 0;
    for (;;) {
        ssize_t n = read(STDIN_FILENO, buf, sizeof(buf));
        if (n < 0) {
            if (errno == EINTR) continue;
            close(fd);
            die("read stdin failed: %s", strerror(errno));
        }
        if (n == 0) break;
        write_all_fd(fd, buf, (size_t)n);
        total += (unsigned long long)n;
    }
    close(fd);
    printf("{\"ok\":true,\"bytes\":%llu}\n", total);
}

static void cmd_commit_upload(const char *temp_arg, const char *target_arg, const char *exclusive_arg) {
    bool exclusive = strcmp(exclusive_arg, "1") == 0;
    char temp[PATH_MAX], target[PATH_MAX];
    resolve_entry(temp_arg, temp);
    resolve_entry(target_arg, target);
    struct stat tst, dst;
    if (lstat(temp, &tst) != 0) die("upload temp is missing: %s", strerror(errno));
    if (!S_ISREG(tst.st_mode)) die("upload temp is not a regular file");
    bool exists = lstat(target, &dst) == 0;
    if (exists) {
        if (exclusive) die("file already exists: %s", target_arg);
        if (!S_ISREG(dst.st_mode)) die("target is not a regular file: %s", target_arg);
        if (chmod(temp, dst.st_mode & 07777) != 0) die("cannot preserve permissions: %s", strerror(errno));
    }
    if (rename(temp, target) != 0) die("cannot commit upload to %s: %s", target_arg, strerror(errno));
    fputs("{\"ok\":true,\"path\":", stdout);
    json_string(target);
    printf(",\"size\":%llu}\n", (unsigned long long)tst.st_size);
}

static void cmd_write(const char *arg, const char *exclusive_arg) {
    bool exclusive = strcmp(exclusive_arg, "1") == 0;
    char full[PATH_MAX];
    resolve_entry(arg, full);
    struct stat st;
    bool exists = lstat(full, &st) == 0;
    if (exists && exclusive) die("file already exists: %s", arg);
    if (exists && !S_ISREG(st.st_mode)) die("not a regular file: %s", arg);
    size_t len = 0;
    unsigned char *buf = read_stdin_all(&len);
    mode_t mode = 0644;
    int flags = O_WRONLY | O_CLOEXEC | O_NOFOLLOW;
    if (exists) {
        mode = st.st_mode & 0777;
        flags |= O_TRUNC;
    } else {
        flags |= O_CREAT | O_EXCL;
    }
    int fd = open(full, flags, mode);
    if (fd < 0) {
        free(buf);
        die("cannot write %s: %s", arg, strerror(errno));
    }
    write_all_fd(fd, buf, len);
    if (fsync(fd) != 0 && errno != EINVAL) { /* best effort */ }
    close(fd);
    free(buf);
    fputs("{\"ok\":true,\"path\":", stdout);
    json_string(full);
    printf(",\"size\":%zu}\n", len);
}

static void cmd_mkdir(const char *arg) {
    char full[PATH_MAX];
    resolve_entry(arg, full);
    if (mkdir(full, 0755) != 0) die("cannot create directory %s: %s", arg, strerror(errno));
    fputs("{\"ok\":true,\"path\":", stdout);
    json_string(full);
    fputs("}\n", stdout);
}

static void cmd_rename(const char *old_arg, const char *new_arg) {
    char oldp[PATH_MAX], newp[PATH_MAX];
    resolve_entry(old_arg, oldp);
    resolve_entry(new_arg, newp);
    if (strcmp(oldp, newp) == 0) die("source and destination are the same");
    struct stat st;
    if (lstat(oldp, &st) != 0) die("cannot rename %s: %s", old_arg, strerror(errno));
    if (lstat(newp, &st) == 0) die("destination already exists: %s", new_arg);
    if (rename(oldp, newp) != 0) die("cannot rename %s: %s", old_arg, strerror(errno));
    fputs("{\"ok\":true,\"from\":", stdout);
    json_string(oldp);
    fputs(",\"to\":", stdout);
    json_string(newp);
    fputs("}\n", stdout);
}

static void remove_tree(const char *path) {
    struct stat st;
    if (lstat(path, &st) != 0) die("cannot delete %s: %s", path, strerror(errno));
    if (!S_ISDIR(st.st_mode)) {
        if (unlink(path) != 0) die("cannot delete %s: %s", path, strerror(errno));
        return;
    }
    DIR *d = opendir(path);
    if (!d) die("cannot open directory %s: %s", path, strerror(errno));
    struct dirent *de;
    while ((de = readdir(d)) != NULL) {
        if (strcmp(de->d_name, ".") == 0 || strcmp(de->d_name, "..") == 0) continue;
        char child[PATH_MAX];
        int n = snprintf(child, sizeof(child), "%s/%s", path, de->d_name);
        if (n < 0 || (size_t)n >= sizeof(child)) {
            closedir(d);
            die("path is too long");
        }
        remove_tree(child);
    }
    closedir(d);
    if (rmdir(path) != 0) die("cannot delete directory %s: %s", path, strerror(errno));
}

static void cmd_delete(const char *arg) {
    char full[PATH_MAX];
    resolve_entry(arg, full);
    remove_tree(full);
    fputs("{\"ok\":true,\"path\":", stdout);
    json_string(full);
    fputs("}\n", stdout);
}

int main(int argc, char **argv) {
    if (argc < 2) {
        fprintf(stderr, "usage: %s list|read|write|mkdir|rename|delete ...\n", argv[0]);
        return 2;
    }
    const char *cmd = argv[1];
    if (strcmp(cmd, "list") == 0 && argc == 3) {
        cmd_list(argv[2]);
    } else if (strcmp(cmd, "read") == 0 && argc == 3) {
        cmd_read(argv[2]);
    } else if (strcmp(cmd, "read-range") == 0 && argc == 5) {
        cmd_read_range(argv[2], argv[3], argv[4]);
    } else if (strcmp(cmd, "write") == 0 && argc == 4) {
        cmd_write(argv[2], argv[3]);
    } else if (strcmp(cmd, "upload-begin") == 0 && argc == 3) {
        cmd_upload_begin(argv[2]);
    } else if (strcmp(cmd, "append") == 0 && argc == 3) {
        cmd_append(argv[2]);
    } else if (strcmp(cmd, "commit-upload") == 0 && argc == 5) {
        cmd_commit_upload(argv[2], argv[3], argv[4]);
    } else if (strcmp(cmd, "mkdir") == 0 && argc == 3) {
        cmd_mkdir(argv[2]);
    } else if (strcmp(cmd, "rename") == 0 && argc == 4) {
        cmd_rename(argv[2], argv[3]);
    } else if (strcmp(cmd, "delete") == 0 && argc == 3) {
        cmd_delete(argv[2]);
    } else {
        fprintf(stderr, "invalid arguments for %s\n", cmd);
        return 2;
    }
    return 0;
}
