/*
 * bloodcp-firewall: narrow firewalld/firewall-cmd wrapper for BloodCP.
 *
 * Runs in unconfined_service_t (via bloodcp_helper_exec_t) as root so the
 * confined bloodcp-web service can inspect and update firewalld rules without
 * needing a polkit agent. Arguments are validated and executed without a shell.
 *
 * Commands:
 *   state                               firewall-cmd --state
 *   zones                               firewall-cmd --list-all-zones
 *   reload                              firewall-cmd --reload
 *   start | stop                        systemctl start|stop firewalld
 *   set-default <zone>                  permanent + runtime set-default-zone
 *   add-service <zone> <service>        permanent + runtime add-service
 *   remove-service <zone> <service>     permanent + runtime remove-service
 *   add-port <zone> <port/proto>        permanent + runtime add-port
 *   remove-port <zone> <port/proto>     permanent + runtime remove-port
 *   add-rich-rule <zone> <rule>         permanent + runtime add-rich-rule
 *   remove-rich-rule <zone> <rule>      permanent + runtime remove-rich-rule
 */
#define _GNU_SOURCE
#include <ctype.h>
#include <errno.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>

static void fail(const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    vfprintf(stderr, fmt, ap);
    va_end(ap);
    fputc('\n', stderr);
    exit(1);
}

static bool valid_zone(const char *s) {
    size_t n = strlen(s);
    if (n == 0 || n > 64 || s[0] == '-') return false;
    for (size_t i = 0; i < n; i++) {
        char c = s[i];
        if (!(isalnum((unsigned char)c) || c == '_' || c == '.' || c == '-')) return false;
    }
    return true;
}

static bool valid_service(const char *s) {
    size_t n = strlen(s);
    if (n == 0 || n > 64 || s[0] == '-') return false;
    for (size_t i = 0; i < n; i++) {
        char c = s[i];
        if (!(isalnum((unsigned char)c) || c == '_' || c == '.' || c == '-')) return false;
    }
    return true;
}

static bool parse_uint(const char **pp, long *out) {
    const char *p = *pp;
    if (!isdigit((unsigned char)*p)) return false;
    long v = 0;
    while (isdigit((unsigned char)*p)) {
        v = v * 10 + (*p - '0');
        if (v > 65535) return false;
        p++;
    }
    *pp = p;
    *out = v;
    return true;
}

static bool valid_port(const char *s) {
    size_t n = strlen(s);
    if (n < 4 || n > 64) return false;
    const char *p = s;
    long a = 0, b = 0;
    if (!parse_uint(&p, &a)) return false;
    if (*p == '-') {
        p++;
        if (!parse_uint(&p, &b)) return false;
        if (b < a) return false;
    } else {
        b = a;
    }
    if (*p != '/') return false;
    p++;
    if (strcmp(p, "tcp") != 0 && strcmp(p, "udp") != 0 && strcmp(p, "sctp") != 0 && strcmp(p, "dccp") != 0) return false;
    return true;
}

static bool valid_rich(const char *s) {
    size_t n = strlen(s);
    if (n == 0 || n > 512) return false;
    for (size_t i = 0; i < n; i++) {
        unsigned char c = (unsigned char)s[i];
        if (c < 0x20 || c == 0x7f) return false;
    }
    return true;
}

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
    size_t cap = 4096, len = 0;
    char *out = malloc(cap);
    if (!out) exit(1);
    for (;;) {
        if (len + 2048 + 1 > cap) { cap *= 2; out = realloc(out, cap); if (!out) exit(1); }
        ssize_t n = read(out_pipe[0], out + len, cap - len - 1);
        if (n < 0) { if (errno == EINTR) continue; break; }
        if (n == 0) break;
        len += (size_t)n;
    }
    out[len] = '\0';
    close(out_pipe[0]);
    cap = 4096; len = 0;
    char *err = malloc(cap);
    if (!err) exit(1);
    for (;;) {
        if (len + 1024 + 1 > cap) { cap *= 2; err = realloc(err, cap); if (!err) exit(1); }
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

static int fw_cmd(char *const args[], char **out, char **err) {
    return run_capture("/usr/bin/firewall-cmd", args, out, err);
}

static int run_single_show(char *const args[]) {
    char *out = NULL, *err = NULL;
    int rc = fw_cmd(args, &out, &err);
    if (rc != 0) {
        if (err && *err) fputs(err, stderr);
        free(out); free(err);
        return rc == 0 ? 1 : rc;
    }
    if (out && *out) fputs(out, stdout);
    free(out); free(err);
    return 0;
}

/* Run a permanent + runtime firewall-cmd pair:
 *   firewall-cmd --permanent [--zone=Z] --<op>=<value>
 *   firewall-cmd [--zone=Z] --<op>=<value>
 */
static int run_pair(const char *zone, const char *op, const char *value) {
    char zopt[128];
    if (zone && *zone) snprintf(zopt, sizeof(zopt), "--zone=%s", zone);
    else zopt[0] = '\0';
    char action[640];
    snprintf(action, sizeof(action), "--%s=%s", op, value);
    char *perm_args[8];
    int n = 0;
    perm_args[n++] = "firewall-cmd";
    perm_args[n++] = "--permanent";
    if (zopt[0]) perm_args[n++] = zopt;
    perm_args[n++] = action;
    perm_args[n] = NULL;
    char *out = NULL, *err = NULL;
    int rc = fw_cmd(perm_args, &out, &err);
    if (rc != 0) {
        if (err && *err) fputs(err, stderr);
        free(out); free(err);
        return rc;
    }
    if (out && *out) fputs(out, stdout);
    free(out); free(err);
    char *runtime_args[8];
    n = 0;
    runtime_args[n++] = "firewall-cmd";
    if (zopt[0]) runtime_args[n++] = zopt;
    runtime_args[n++] = action;
    runtime_args[n] = NULL;
    out = NULL; err = NULL;
    rc = fw_cmd(runtime_args, &out, &err);
    if (rc != 0) {
        if (err && *err) fputs(err, stderr);
        free(out); free(err);
        return rc;
    }
    if (out && *out) fputs(out, stdout);
    free(out); free(err);
    return 0;
}

int main(int argc, char **argv) {
    if (argc < 2) fail("usage: bloodcp-firewall state|zones|reload|start|stop|set-default|add-service|remove-service|add-port|remove-port|add-rich-rule|remove-rich-rule ...");
    const char *cmd = argv[1];
    if (strcmp(cmd, "state") == 0 && argc == 2) {
        char *args[] = { "firewall-cmd", "--state", NULL };
        return run_single_show(args);
    }
    if (strcmp(cmd, "zones") == 0 && argc == 2) {
        char *args[] = { "firewall-cmd", "--list-all-zones", NULL };
        return run_single_show(args);
    }
    if (strcmp(cmd, "reload") == 0 && argc == 2) {
        char *args[] = { "firewall-cmd", "--reload", NULL };
        return run_single_show(args);
    }
    if ((strcmp(cmd, "start") == 0 || strcmp(cmd, "stop") == 0) && argc == 2) {
        char *args[] = { "systemctl", (char *)cmd, "firewalld", NULL };
        char *out = NULL, *err = NULL;
        int rc = run_capture("/usr/bin/systemctl", args, &out, &err);
        if (rc != 0) { if (err && *err) fputs(err, stderr); }
        else if (out && *out) fputs(out, stdout);
        free(out); free(err);
        return rc;
    }
    if (strcmp(cmd, "set-default") == 0 && argc == 3) {
        if (!valid_zone(argv[2])) fail("invalid zone");
        char action[128];
        snprintf(action, sizeof(action), "--set-default-zone=%s", argv[2]);
        char *args[] = { "firewall-cmd", action, NULL };
        return run_single_show(args);
    }
    if ((strcmp(cmd, "add-service") == 0 || strcmp(cmd, "remove-service") == 0) && argc == 4) {
        if (!valid_zone(argv[2])) fail("invalid zone");
        if (!valid_service(argv[3])) fail("invalid service");
        return run_pair(argv[2], cmd, argv[3]);
    }
    if ((strcmp(cmd, "add-port") == 0 || strcmp(cmd, "remove-port") == 0) && argc == 4) {
        if (!valid_zone(argv[2])) fail("invalid zone");
        if (!valid_port(argv[3])) fail("invalid port (use port/proto or start-end/proto)");
        return run_pair(argv[2], cmd, argv[3]);
    }
    if ((strcmp(cmd, "add-rich-rule") == 0 || strcmp(cmd, "remove-rich-rule") == 0) && argc == 4) {
        if (!valid_zone(argv[2])) fail("invalid zone");
        if (!valid_rich(argv[3])) fail("invalid rich rule");
        return run_pair(argv[2], cmd, argv[3]);
    }
    fail("invalid command or arguments");
    return 2;
}
