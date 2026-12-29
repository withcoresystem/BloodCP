/*
 * bloodcp-selinux: SELinux status/administration helper for BloodCP.
 *
 * Runs in unconfined_service_t (via bloodcp_helper_exec_t) so it can read
 * selinuxfs, audit.log and run setsebool/setenforce while bloodcp-web stays
 * confined. No shell is used; arguments are validated before exec.
 *
 * Commands:
 *   overview                         JSON status + booleans + modules + recent AVCs
 *   set-mode enforcing|permissive    change the current SELinux mode
 *   set-boolean <name> on|off        persist and apply an SELinux boolean
 *   restorecon <path>                recursively restore default file contexts
 *   schedule-relabel                 set SELINUX=enforcing in /etc/selinux/config
 *                                    and create /.autorelabel for next boot
 */
#define _GNU_SOURCE
#include <ctype.h>
#include <errno.h>
#include <fcntl.h>
#include <stdbool.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>

#define MAX_AVCS 50
#define MAX_BOOLS 1024
#define MAX_MODS 2048
#define MAX_NAME 160

struct avc_item {
    unsigned long long ts;
    char perms[128];
    char comm[128];
    char scontext[256];
    char tcontext[256];
    char tclass[64];
    bool permissive;
};

struct bool_item {
    char name[MAX_NAME];
    bool value;
};

struct mod_item {
    char name[MAX_NAME];
    char version[64];
};

static struct avc_item g_avcs[MAX_AVCS];
static size_t g_avc_count = 0;
static size_t g_avc_next = 0;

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
        else if (c < 0x20) printf("\\u%04x", (unsigned)c);
        else fputc((int)c, stdout);
    }
    fputc('"', stdout);
}

static bool read_small_file(const char *path, char *buf, size_t size) {
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return false;
    ssize_t n = read(fd, buf, size - 1);
    close(fd);
    if (n < 0) return false;
    buf[n] = '\0';
    while (n > 0 && (buf[n - 1] == '\n' || buf[n - 1] == '\r' || buf[n - 1] == ' ')) {
        buf[--n] = '\0';
    }
    return true;
}

/* Run a program without a shell, capturing stdout and stderr. */
static int run_capture(const char *prog, char *const argv[], char **out_stdout, char **out_stderr) {
    int out_pipe[2], err_pipe[2];
    if (pipe(out_pipe) != 0 || pipe(err_pipe) != 0) return -1;
    pid_t pid = fork();
    if (pid < 0) return -1;
    if (pid == 0) {
        dup2(out_pipe[1], STDOUT_FILENO);
        dup2(err_pipe[1], STDERR_FILENO);
        close(out_pipe[0]); close(out_pipe[1]);
        close(err_pipe[0]); close(err_pipe[1]);
        execv(prog, argv);
        _exit(127);
    }
    close(out_pipe[1]);
    close(err_pipe[1]);
    size_t cap = 8192, len = 0;
    char *out = malloc(cap);
    if (!out) die("out of memory");
    for (;;) {
        if (len + 4096 + 1 > cap) {
            cap *= 2;
            out = realloc(out, cap);
            if (!out) die("out of memory");
        }
        ssize_t n = read(out_pipe[0], out + len, cap - len - 1);
        if (n < 0) { if (errno == EINTR) continue; break; }
        if (n == 0) break;
        len += (size_t)n;
    }
    out[len] = '\0';
    close(out_pipe[0]);
    cap = 4096; len = 0;
    char *err = malloc(cap);
    if (!err) die("out of memory");
    for (;;) {
        if (len + 1024 + 1 > cap) {
            cap *= 2;
            err = realloc(err, cap);
            if (!err) die("out of memory");
        }
        ssize_t n = read(err_pipe[0], err + len, cap - len - 1);
        if (n < 0) { if (errno == EINTR) continue; break; }
        if (n == 0) break;
        len += (size_t)n;
    }
    err[len] = '\0';
    close(err_pipe[0]);
    int status = 0;
    while (waitpid(pid, &status, 0) < 0 && errno == EINTR) {}
    if (out_stdout) *out_stdout = out; else free(out);
    if (out_stderr) *out_stderr = err; else free(err);
    if (WIFEXITED(status)) return WEXITSTATUS(status);
    return 1;
}

static void trim_end(char *s) {
    size_t n = strlen(s);
    while (n > 0 && (s[n - 1] == '\n' || s[n - 1] == '\r' || s[n - 1] == ' ' || s[n - 1] == '\t')) s[--n] = '\0';
}

static void copy_field(char *dst, size_t dst_size, const char *src, size_t len) {
    if (len >= dst_size) len = dst_size - 1;
    memcpy(dst, src, len);
    dst[len] = '\0';
    trim_end(dst);
}

static void parse_avc_line(const char *line) {
    const char *ts_p = strstr(line, "audit(");
    if (!ts_p) return;
    struct avc_item it;
    memset(&it, 0, sizeof(it));
    it.ts = strtoull(ts_p + 6, NULL, 10);
    const char *p = strstr(line, "avc:");
    if (!p) return;
    const char *lb = strchr(p, '{');
    const char *rb = lb ? strchr(lb, '}') : NULL;
    if (lb && rb) {
        const char *start = lb + 1;
        while (start < rb && isspace((unsigned char)*start)) start++;
        copy_field(it.perms, sizeof(it.perms), start, (size_t)(rb - start));
    }
    const char *comm = strstr(line, "comm=\"");
    if (comm) {
        comm += 6;
        const char *end = strchr(comm, '"');
        if (end) copy_field(it.comm, sizeof(it.comm), comm, (size_t)(end - comm));
    }
    const char *sc = strstr(line, "scontext=");
    if (sc) {
        sc += 9;
        const char *end = sc;
        while (*end && !isspace((unsigned char)*end)) end++;
        copy_field(it.scontext, sizeof(it.scontext), sc, (size_t)(end - sc));
    }
    const char *tc = strstr(line, "tcontext=");
    if (tc) {
        tc += 9;
        const char *end = tc;
        while (*end && !isspace((unsigned char)*end)) end++;
        copy_field(it.tcontext, sizeof(it.tcontext), tc, (size_t)(end - tc));
    }
    const char *cl = strstr(line, "tclass=");
    if (cl) {
        cl += 7;
        const char *end = cl;
        while (*end && !isspace((unsigned char)*end)) end++;
        copy_field(it.tclass, sizeof(it.tclass), cl, (size_t)(end - cl));
    }
    const char *perm = strstr(line, "permissive=");
    if (perm) it.permissive = atoi(perm + 11) != 0;
    g_avcs[g_avc_next] = it;
    g_avc_next = (g_avc_next + 1) % MAX_AVCS;
    if (g_avc_count < MAX_AVCS) g_avc_count++;
}

static void load_avcs(void) {
    FILE *f = fopen("/var/log/audit/audit.log", "r");
    if (!f) return;
    char *line = NULL;
    size_t cap = 0;
    ssize_t n;
    while ((n = getline(&line, &cap, f)) >= 0) {
        (void)n;
        if (strstr(line, "type=AVC ")) parse_avc_line(line);
    }
    free(line);
    fclose(f);
}

static void print_overview(void) {
    char enforce_buf[16] = "";
    char vers_buf[32] = "";
    char mls_buf[16] = "";
    bool has_selinux = read_small_file("/sys/fs/selinux/enforce", enforce_buf, sizeof(enforce_buf));
    bool enforcing = has_selinux && strcmp(enforce_buf, "1") == 0;
    const char *mode = has_selinux ? (enforcing ? "Enforcing" : "Permissive") : "Disabled";
    read_small_file("/sys/fs/selinux/policyvers", vers_buf, sizeof(vers_buf));
    bool mls = read_small_file("/sys/fs/selinux/mls", mls_buf, sizeof(mls_buf)) && strcmp(mls_buf, "1") == 0;
    char config_mode[32] = "unknown";
    char policy_type[64] = "unknown";
    FILE *cf = fopen("/etc/selinux/config", "r");
    if (cf) {
        char line[512];
        while (fgets(line, sizeof(line), cf)) {
            char *t = line;
            while (*t == ' ' || *t == '\t') t++;
            if (strncmp(t, "SELINUX=", 8) == 0) {
                char *v = t + 8;
                while (*v == '"') v++;
                copy_field(config_mode, sizeof(config_mode), v, strcspn(v, "\"\r\n"));
                for (char *q = config_mode; *q; q++) *q = (char)tolower((unsigned char)*q);
            } else if (strncmp(t, "SELINUXTYPE=", 12) == 0) {
                char *v = t + 12;
                while (*v == '"') v++;
                copy_field(policy_type, sizeof(policy_type), v, strcspn(v, "\"\r\n"));
            }
        }
        fclose(cf);
    }
    fputs("{\"status\":{\"mode\":", stdout);
    json_string(mode);
    printf(",\"enforcing\":%s,\"policy_version\":", enforcing ? "true" : "false");
    json_string(vers_buf);
    printf(",\"mls\":%s,\"config_mode\":", mls ? "true" : "false");
    json_string(config_mode);
    fputs(",\"policy_type\":", stdout);
    json_string(policy_type);
    printf(",\"autorelabel\":%s", access("/.autorelabel", F_OK) == 0 ? "true" : "false");
    fputs("},\"booleans\":[", stdout);
    char *bo_out = NULL, *bo_err = NULL;
    int brc = run_capture("/usr/sbin/getsebool", (char *const[]){"getsebool", "-a", NULL}, &bo_out, &bo_err);
    bool first = true;
    if (brc == 0 && bo_out) {
        char *save = NULL;
        for (char *line = strtok_r(bo_out, "\n", &save); line; line = strtok_r(NULL, "\n", &save)) {
            char *arrow = strstr(line, " --> ");
            if (!arrow) continue;
            *arrow = '\0';
            char *name = line;
            char *val = arrow + 5;
            trim_end(name);
            trim_end(val);
            if (!*name) continue;
            if (!first) fputc(',', stdout);
            first = false;
            fputs("{\"name\":", stdout);
            json_string(name);
            printf(",\"value\":%s}", strcmp(val, "on") == 0 ? "true" : "false");
        }
    }
    fputs("],\"modules\":[", stdout);
    char *mo_out = NULL, *mo_err = NULL;
    int mrc = run_capture("/usr/sbin/semodule", (char *const[]){"semodule", "-l", NULL}, &mo_out, &mo_err);
    first = true;
    if (mrc == 0 && mo_out) {
        char *save = NULL;
        for (char *line = strtok_r(mo_out, "\n", &save); line; line = strtok_r(NULL, "\n", &save)) {
            char name[MAX_NAME] = "";
            char ver[64] = "";
            while (*line == ' ' || *line == '\t') line++;
            if (!*line) continue;
            char *sep = line;
            while (*sep && *sep != ' ' && *sep != '\t' && *sep != '\r') sep++;
            copy_field(name, sizeof(name), line, (size_t)(sep - line));
            while (*sep == ' ' || *sep == '\t') sep++;
            copy_field(ver, sizeof(ver), sep, strcspn(sep, "\r\n"));
            if (!*name) continue;
            if (!first) fputc(',', stdout);
            first = false;
            fputs("{\"name\":", stdout);
            json_string(name);
            fputs(",\"version\":", stdout);
            json_string(ver);
            fputc('}', stdout);
        }
    }
    free(bo_out); free(bo_err); free(mo_out); free(mo_err);
    fputs("],\"avcs\":[", stdout);
    if (g_avc_count > 0) {
        for (size_t k = 0; k < g_avc_count; k++) {
            size_t idx;
            if (g_avc_count < MAX_AVCS) idx = g_avc_count - 1 - k;
            else idx = (g_avc_next + MAX_AVCS - 1 - k) % MAX_AVCS;
            const struct avc_item *it = &g_avcs[idx];
            if (k) fputc(',', stdout);
            printf("{\"ts\":%llu,\"perms\":", it->ts);
            json_string(it->perms);
            fputs(",\"comm\":", stdout);
            json_string(it->comm);
            fputs(",\"scontext\":", stdout);
            json_string(it->scontext);
            fputs(",\"tcontext\":", stdout);
            json_string(it->tcontext);
            fputs(",\"tclass\":", stdout);
            json_string(it->tclass);
            printf(",\"permissive\":%s}", it->permissive ? "true" : "false");
        }
    }
    fputs("]}\n", stdout);
}

static bool valid_bool_name(const char *s) {
    size_t n = strlen(s);
    if (n == 0 || n > 128) return false;
    for (size_t i = 0; i < n; i++) {
        if (!(isalnum((unsigned char)s[i]) || s[i] == '_')) return false;
    }
    return true;
}

static char *read_entire_file(const char *path, size_t *out_len) {
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) {
        if (errno == ENOENT) {
            *out_len = 0;
            return strdup("");
        }
        return NULL;
    }
    size_t cap = 4096, len = 0;
    char *buf = malloc(cap);
    if (!buf) { close(fd); return NULL; }
    for (;;) {
        if (len + 2048 + 1 > cap) {
            cap *= 2;
            char *nb = realloc(buf, cap);
            if (!nb) { free(buf); close(fd); return NULL; }
            buf = nb;
        }
        ssize_t n = read(fd, buf + len, cap - len - 1);
        if (n < 0) {
            if (errno == EINTR) continue;
            free(buf); close(fd); return NULL;
        }
        if (n == 0) break;
        len += (size_t)n;
    }
    close(fd);
    buf[len] = '\0';
    *out_len = len;
    return buf;
}

static bool write_selinux_enforcing(void) {
    size_t len = 0;
    char *src = read_entire_file("/etc/selinux/config", &len);
    if (!src) return false;
    size_t cap = len * 2 + 256;
    char *dst = malloc(cap);
    if (!dst) { free(src); return false; }
    size_t olen = 0, pos = 0;
    bool seen_selinux = false, seen_type = false;
    while (pos < len) {
        size_t end = pos;
        while (end < len && src[end] != '\n') end++;
        size_t line_len = end - pos;
        bool has_nl = end < len;
        size_t t = 0;
        while (t < line_len && (src[pos + t] == ' ' || src[pos + t] == '\t')) t++;
        const char *body = src + pos + t;
        size_t blen = line_len - t;
        if (blen >= 8 && memcmp(body, "SELINUX=", 8) == 0) {
            memcpy(dst + olen, "SELINUX=enforcing\n", 18);
            olen += 18;
            seen_selinux = true;
        } else if (blen >= 12 && memcmp(body, "SELINUXTYPE=", 12) == 0) {
            memcpy(dst + olen, src + pos, line_len);
            olen += line_len;
            dst[olen++] = '\n';
            seen_type = true;
        } else {
            if (line_len > 0) {
                memcpy(dst + olen, src + pos, line_len);
                olen += line_len;
            }
            if (has_nl || line_len > 0) dst[olen++] = '\n';
        }
        pos = end + (has_nl ? 1 : 0);
    }
    if (!seen_selinux) {
        memcpy(dst + olen, "SELINUX=enforcing\n", 18);
        olen += 18;
    }
    if (!seen_type) {
        memcpy(dst + olen, "SELINUXTYPE=targeted\n", 21);
        olen += 21;
    }
    int fd = open("/etc/selinux/config", O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
    if (fd < 0) { free(src); free(dst); return false; }
    size_t off = 0;
    bool ok = true;
    while (off < olen) {
        ssize_t w = write(fd, dst + off, olen - off);
        if (w < 0) {
            if (errno == EINTR) continue;
            ok = false;
            break;
        }
        off += (size_t)w;
    }
    if (ok) (void)fsync(fd);
    close(fd);
    free(src);
    free(dst);
    return ok;
}

static bool create_autorelabel_file(void) {
    int fd = open("/.autorelabel", O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
    if (fd < 0) return false;
    (void)fchmod(fd, 0644);
    (void)fchown(fd, 0, 0);
    (void)fsync(fd);
    close(fd);
    char *out = NULL, *err = NULL;
    (void)run_capture("/usr/sbin/restorecon", (char *const[]){"restorecon", "-F", "/.autorelabel", NULL}, &out, &err);
    free(out);
    free(err);
    return true;
}

int main(int argc, char **argv) {
    if (argc < 2) {
        fprintf(stderr, "usage: %s overview|set-mode|set-boolean|restorecon|schedule-relabel ...\n", argv[0]);
        return 2;
    }
    const char *cmd = argv[1];
    if (strcmp(cmd, "overview") == 0) {
        load_avcs();
        print_overview();
        return 0;
    }
    if (strcmp(cmd, "set-mode") == 0) {
        if (argc != 3) return 2;
        const char *mode = argv[2];
        const char *val;
        if (strcmp(mode, "enforcing") == 0) val = "1";
        else if (strcmp(mode, "permissive") == 0) val = "0";
        else {
            fprintf(stderr, "mode must be enforcing or permissive\n");
            return 2;
        }
        char *out = NULL, *err = NULL;
        int rc = run_capture("/usr/sbin/setenforce", (char *const[]){"setenforce", (char *)val, NULL}, &out, &err);
        if (rc != 0) {
            fprintf(stderr, "%s", (err && *err) ? err : "setenforce failed");
            free(out); free(err);
            return 1;
        }
        free(out); free(err);
        fputs("{\"ok\":true,\"mode\":", stdout);
        json_string(mode);
        fputs("}\n", stdout);
        return 0;
    }
    if (strcmp(cmd, "set-boolean") == 0) {
        if (argc != 4) return 2;
        const char *name = argv[2];
        const char *value = argv[3];
        if (!valid_bool_name(name)) {
            fprintf(stderr, "invalid boolean name\n");
            return 2;
        }
        const char *onoff;
        if (strcmp(value, "on") == 0 || strcmp(value, "true") == 0 || strcmp(value, "1") == 0) onoff = "on";
        else if (strcmp(value, "off") == 0 || strcmp(value, "false") == 0 || strcmp(value, "0") == 0) onoff = "off";
        else {
            fprintf(stderr, "boolean value must be on or off\n");
            return 2;
        }
        char *out = NULL, *err = NULL;
        int rc = run_capture("/usr/sbin/setsebool", (char *const[]){"setsebool", "-P", (char *)name, (char *)onoff, NULL}, &out, &err);
        if (rc != 0) {
            fprintf(stderr, "%s", (err && *err) ? err : "setsebool failed");
            free(out); free(err);
            return 1;
        }
        free(out); free(err);
        fputs("{\"ok\":true,\"name\":", stdout);
        json_string(name);
        fputs(",\"value\":", stdout);
        json_string(onoff);
        fputs("}\n", stdout);
        return 0;
    }
    if (strcmp(cmd, "schedule-relabel") == 0) {
        if (argc != 2) return 2;
        if (!write_selinux_enforcing()) {
            fprintf(stderr, "could not update /etc/selinux/config: %s\n", strerror(errno));
            return 1;
        }
        if (!create_autorelabel_file()) {
            fprintf(stderr, "could not create /.autorelabel: %s\n", strerror(errno));
            return 1;
        }
        char enforce_buf[16] = "";
        bool has_selinux = read_small_file("/sys/fs/selinux/enforce", enforce_buf, sizeof(enforce_buf));
        const char *mode = has_selinux ? (strcmp(enforce_buf, "1") == 0 ? "Enforcing" : "Permissive") : "Disabled";
        fputs("{\"ok\":true,\"config_mode\":\"enforcing\",\"autorelabel\":true,\"reboot_required\":true,\"mode\":", stdout);
        json_string(mode);
        fputs("}\n", stdout);
        return 0;
    }
    if (strcmp(cmd, "restorecon") == 0) {
        if (argc != 3) return 2;
        const char *path = argv[2];
        if (path[0] != '/' || strlen(path) >= 4096) {
            fprintf(stderr, "path must be absolute\n");
            return 2;
        }
        char *out = NULL, *err = NULL;
        int rc = run_capture("/usr/sbin/restorecon", (char *const[]){"restorecon", "-R", "-v", (char *)path, NULL}, &out, &err);
        if (rc != 0) {
            fprintf(stderr, "%s", (err && *err) ? err : "restorecon failed");
            free(out); free(err);
            return 1;
        }
        free(out); free(err);
        fputs("{\"ok\":true}\n", stdout);
        return 0;
    }
    fprintf(stderr, "unknown command: %s\n", cmd);
    return 2;
}
