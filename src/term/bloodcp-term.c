/*
 * bloodcp-term: per-terminal PTY helper for the BloodCP web console.
 *
 * Spawned by the root bloodcp-web service as:
 *   bloodcp-term SOCKET UID GID HOME USER COLS ROWS
 *
 * Drops privileges to UID/GID, starts a login shell on a fresh PTY as that
 * user, and serves a tiny request/response protocol on a 0600 Unix socket:
 *   request  = 1 byte cmd + u32be payload_len + payload
 *   reply    = 1 byte flags + u32be data_len + data
 * Commands: 'R' read pending output (payload = optional u32be max),
 *           'I' input bytes, 'S' resize (u32be cols, u32be rows),
 *           'C' close.
 * Reply flags for 'R': bit0 = no more output (EOF/child exited), bit1 = child reaped.
 * The helper exits when told to close, after 15 minutes without requests, or
 * on SIGTERM/SIGINT/SIGHUP.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <grp.h>
#include <poll.h>
#include <pty.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <termios.h>
#include <time.h>
#include <unistd.h>

#define OUT_CAP (512u * 1024u)
#define IDLE_EXIT_SECS (15 * 60)
#define MAX_PAYLOAD 65536u

static volatile sig_atomic_t g_stop = 0;
static int g_master = -1;
static int g_listen = -1;
static pid_t g_child = -1;
static const char *g_sock_path = NULL;
static int g_reaped = 0;
static int g_master_eof = 0;
static uint8_t *g_out = NULL;
static size_t g_out_len = 0;

static void on_signal(int sig) { (void)sig; g_stop = 1; }

static void put_u32(uint8_t *p, uint32_t v) {
    p[0] = (uint8_t)(v >> 24); p[1] = (uint8_t)(v >> 16);
    p[2] = (uint8_t)(v >> 8); p[3] = (uint8_t)v;
}
static uint32_t get_u32(const uint8_t *p) {
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) | ((uint32_t)p[2] << 8) | (uint32_t)p[3];
}

static int read_full(int fd, void *buf, size_t n) {
    size_t got = 0;
    while (got < n) {
        ssize_t r = read(fd, (char *)buf + got, n - got);
        if (r < 0) { if (errno == EINTR) continue; return -1; }
        if (r == 0) return -1;
        got += (size_t)r;
    }
    return 0;
}
static int write_full(int fd, const void *buf, size_t n) {
    size_t done = 0;
    while (done < n) {
        ssize_t w = write(fd, (const char *)buf + done, n - done);
        if (w < 0) { if (errno == EINTR) continue; return -1; }
        done += (size_t)w;
    }
    return 0;
}

static void check_child(void) {
    if (g_reaped || g_child <= 0) return;
    int st;
    pid_t r = waitpid(g_child, &st, WNOHANG);
    if (r == g_child) g_reaped = 1;
}

static void drain_master(void) {
    if (g_master < 0) return;
    uint8_t tmp[65536];
    while (g_out_len < OUT_CAP) {
        size_t room = OUT_CAP - g_out_len;
        size_t want = room < sizeof(tmp) ? room : sizeof(tmp);
        ssize_t r = read(g_master, tmp, want);
        if (r > 0) {
            memcpy(g_out + g_out_len, tmp, (size_t)r);
            g_out_len += (size_t)r;
            if ((size_t)r < want) break;
        } else if (r == 0) {
            g_master_eof = 1;
            break;
        } else if (errno == EINTR) {
            continue;
        } else if (errno == EAGAIN || errno == EWOULDBLOCK) {
            break;
        } else {
            g_master_eof = 1;
            break;
        }
    }
}

static void cleanup(void) {
    if (g_listen >= 0) { close(g_listen); g_listen = -1; }
    if (g_sock_path) unlink(g_sock_path);
    if (g_child > 0) {
        int st;
        if (waitpid(g_child, &st, WNOHANG) == 0) {
            kill(g_child, SIGHUP);
            kill(-g_child, SIGHUP);
            for (int i = 0; i < 20; i++) {
                if (waitpid(g_child, &st, WNOHANG) == g_child) { g_child = -1; break; }
                usleep(50000);
            }
            if (g_child > 0) { kill(g_child, SIGKILL); waitpid(g_child, &st, 0); g_child = -1; }
        } else {
            g_child = -1;
        }
    }
    if (g_master >= 0) { close(g_master); g_master = -1; }
    free(g_out); g_out = NULL;
}

static void handle_client(int cfd) {
    struct timeval tv = { .tv_sec = 3, .tv_usec = 0 };
    setsockopt(cfd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
    setsockopt(cfd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));

    uint8_t hdr[5];
    if (read_full(cfd, hdr, sizeof(hdr)) != 0) return;
    uint8_t cmd = hdr[0];
    uint32_t len = get_u32(hdr + 1);
    if (len > MAX_PAYLOAD) return;
    uint8_t payload[MAX_PAYLOAD];
    if (len > 0 && read_full(cfd, payload, len) != 0) return;

    uint8_t rh[5] = { 0, 0, 0, 0, 0 };
    if (cmd == 'R') {
        drain_master();
        check_child();
        uint32_t want = 16384u;
        if (len == 4) {
            want = get_u32(payload);
            if (want == 0 || want > 32768u) want = 32768u;
        }
        uint32_t n = g_out_len < (size_t)want ? (uint32_t)g_out_len : want;
        uint8_t flags = 0;
        if (n == 0 && (g_master_eof || g_reaped)) flags |= 1u;
        if (g_reaped) flags |= 2u;
        rh[0] = flags;
        put_u32(rh + 1, n);
        if (write_full(cfd, rh, 5) == 0 && n > 0) write_full(cfd, g_out, n);
        if (n > 0) {
            memmove(g_out, g_out + n, g_out_len - n);
            g_out_len -= n;
        }
    } else if (cmd == 'I') {
        size_t off = 0;
        int tries = 0;
        while (off < len && g_master >= 0 && tries < 400) {
            ssize_t w = write(g_master, payload + off, len - off);
            if (w > 0) {
                off += (size_t)w;
            } else if (w < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) {
                usleep(5000);
                tries++;
            } else if (w < 0 && errno == EINTR) {
                continue;
            } else {
                break;
            }
        }
        write_full(cfd, rh, 5);
    } else if (cmd == 'S') {
        if (len == 8) {
            uint32_t cols = get_u32(payload);
            uint32_t rows = get_u32(payload + 4);
            if (cols >= 2 && cols <= 1000 && rows >= 2 && rows <= 600 && g_master >= 0) {
                struct winsize ws;
                memset(&ws, 0, sizeof(ws));
                ws.ws_col = (unsigned short)cols;
                ws.ws_row = (unsigned short)rows;
                ioctl(g_master, TIOCSWINSZ, &ws);
            }
        }
        write_full(cfd, rh, 5);
    } else if (cmd == 'C') {
        g_stop = 1;
        write_full(cfd, rh, 5);
    } else {
        write_full(cfd, rh, 5);
    }
}

int main(int argc, char **argv) {
    if (argc != 8) {
        fprintf(stderr, "usage: %s SOCKET UID GID HOME USER COLS ROWS\n", argv[0]);
        return 2;
    }
    const char *sock = argv[1];
    uid_t uid = (uid_t)strtoul(argv[2], NULL, 10);
    gid_t gid = (gid_t)strtoul(argv[3], NULL, 10);
    const char *home = argv[4];
    const char *user = argv[5];
    unsigned long cols = strtoul(argv[6], NULL, 10);
    unsigned long rows = strtoul(argv[7], NULL, 10);
    if (cols < 2 || cols > 1000) cols = 80;
    if (rows < 2 || rows > 600) rows = 24;

    /* Double-fork so the long-lived helper is reparented to PID 1 (systemd
       reaps it) and our launcher parent can exit at once for the server. */
    pid_t d1 = fork();
    if (d1 < 0) return 1;
    if (d1 > 0) _exit(0);
    if (setsid() < 0) _exit(1);
    pid_t d2 = fork();
    if (d2 < 0) _exit(1);
    if (d2 > 0) _exit(0);
    int dn = open("/dev/null", O_RDWR);
    if (dn >= 0) {
        dup2(dn, STDIN_FILENO);
        dup2(dn, STDOUT_FILENO);
        dup2(dn, STDERR_FILENO);
        if (dn > 2) close(dn);
    }

    signal(SIGPIPE, SIG_IGN);
    signal(SIGTERM, on_signal);
    signal(SIGINT, on_signal);
    signal(SIGHUP, on_signal);
    umask(077);

    g_sock_path = sock;
    unlink(sock);
    g_listen = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (g_listen < 0) { perror("socket"); return 1; }
    struct sockaddr_un addr;
    memset(&addr, 0, sizeof(addr));
    addr.sun_family = AF_UNIX;
    if (strlen(sock) >= sizeof(addr.sun_path)) { fprintf(stderr, "socket path too long\n"); return 2; }
    strcpy(addr.sun_path, sock);
    if (bind(g_listen, (struct sockaddr *)&addr, sizeof(addr)) < 0) { perror("bind"); return 1; }
    chmod(sock, 0600);
    if (listen(g_listen, 8) < 0) { perror("listen"); return 1; }

    g_out = malloc(OUT_CAP);
    if (!g_out) return 1;

    struct winsize ws;
    memset(&ws, 0, sizeof(ws));
    ws.ws_col = (unsigned short)cols;
    ws.ws_row = (unsigned short)rows;
    pid_t pid = forkpty(&g_master, NULL, NULL, &ws);
    if (pid < 0) { perror("forkpty"); cleanup(); return 1; }
    if (pid == 0) {
        if (initgroups(user, gid) != 0) _exit(126);
        if (setgid(gid) != 0) _exit(126);
        if (setuid(uid) != 0) _exit(126);
        if (chdir(home) != 0) chdir("/");
        setenv("HOME", home, 1);
        setenv("USER", user, 1);
        setenv("LOGNAME", user, 1);
        setenv("SHELL", "/bin/bash", 1);
        setenv("TERM", "xterm-256color", 1);
        unsetenv("LD_LIBRARY_PATH");
        execl("/bin/bash", "-bash", (char *)NULL);
        _exit(127);
    }
    g_child = pid;
    int fl = fcntl(g_master, F_GETFL, 0);
    if (fl >= 0) fcntl(g_master, F_SETFL, fl | O_NONBLOCK);

    time_t last = time(NULL);
    while (!g_stop) {
        struct pollfd fds[2];
        fds[0].fd = g_listen;
        fds[0].events = POLLIN;
        fds[0].revents = 0;
        nfds_t nfds = 1;
        if (g_master >= 0 && !g_master_eof && g_out_len < OUT_CAP) {
            fds[1].fd = g_master;
            fds[1].events = POLLIN;
            fds[1].revents = 0;
            nfds = 2;
        }
        int pr = poll(fds, nfds, 500);
        if (pr < 0) {
            if (errno == EINTR) continue;
            break;
        }
        if (nfds == 2 && (fds[1].revents & (POLLIN | POLLHUP | POLLERR))) drain_master();
        if (fds[0].revents & POLLIN) {
            int cfd = accept(g_listen, NULL, NULL);
            if (cfd >= 0) {
                last = time(NULL);
                handle_client(cfd);
                close(cfd);
            }
        }
        check_child();
        time_t now = time(NULL);
        if (now - last > IDLE_EXIT_SECS) break;
    }
    cleanup();
    return 0;
}
