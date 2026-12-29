/*
 * bloodcp-podman: narrow Podman CLI wrapper for BloodCP.
 *
 * Runs in unconfined_service_t (via bloodcp_helper_exec_t) and executes podman
 * with fixed arguments and no shell. The web backend validates all user input
 * and enforces policy before invoking this helper.
 *
 * Commands:
 *   ps                                   podman ps -a --format json
 *   pods                                 podman pod ps --format json
 *   images                               podman images --format json
 *   info                                 podman info --format json
 *   networks                             podman network ls --format json
 *   volumes                              podman volume ls --format json
 *   logs <id> <tail>                     podman logs --tail N <id>
 *   start|stop|restart|pause|unpause|kill <id>
 *                                        container lifecycle action
 *   rm <id>                              podman rm -f <id>
 *   pull <image>                         podman pull <image>
 *   rmi <image-ref>                      podman rmi <image-ref>
 *   search <registry|-> <query> <limit>  podman search --format json ...
 *   run <image> <name|-> <ports|-> <pod|-> [cmd...]
 *                                        podman run -d [--name] [-p ...] [--pod] image [cmd...]
 *   pod-create <name> <ports|->          podman pod create --name ... [-p ...]
 *   pod-start|pod-stop|pod-restart|pod-pause|pod-unpause|pod-kill|pod-rm <id>
 *                                        pod lifecycle action
 */
#define _GNU_SOURCE
#include <errno.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define MAX_ARGS 128

static void fail(const char *msg) {
    fprintf(stderr, "%s\n", msg);
    exit(2);
}

static int exec_podman(char **args) {
    if (setenv("HOME", "/root", 1) != 0) { /* ignored */ }
    if (setenv("LC_ALL", "C", 1) != 0) { /* ignored */ }
    if (access("/usr/bin/podman", X_OK) == 0) {
        args[0] = "podman";
        execv("/usr/bin/podman", args);
    } else {
        args[0] = "podman";
        execvp("podman", args);
    }
    fprintf(stderr, "cannot execute podman: %s\n", strerror(errno));
    return 127;
}

static bool valid_id(const char *s) {
    if (!s || !*s || s[0] == '-' || strlen(s) > 128) return false;
    for (const char *p = s; *p; p++) {
        if (!((*p >= 'a' && *p <= 'z') || (*p >= 'A' && *p <= 'Z') ||
              (*p >= '0' && *p <= '9') || *p == '_' || *p == '.' || *p == '-')) return false;
    }
    return true;
}

static bool valid_image_ref(const char *s) {
    if (!s || !*s || strlen(s) > 256 || s[0] == '-') return false;
    for (const char *p = s; *p; p++) {
        if (!((*p >= 'a' && *p <= 'z') || (*p >= 'A' && *p <= 'Z') ||
              (*p >= '0' && *p <= '9') || *p == '_' || *p == '.' || *p == '-' ||
              *p == '/' || *p == ':' || *p == '@')) return false;
    }
    return true;
}

static bool valid_ports(const char *s) {
    if (!s || !*s || s[0] == '-') return false;
    for (const char *p = s; *p; p++) {
        if (!((*p >= '0' && *p <= '9') || *p == ':' || *p == ',' || *p == '.' ||
              (*p >= 'a' && *p <= 'z') || (*p >= 'A' && *p <= 'Z') || *p == '-')) {
            return false;
        }
    }
    return true;
}

static bool valid_registry(const char *s) {
    if (!s || !*s || strlen(s) > 128) return false;
    if (strcmp(s, "-") == 0) return true;
    for (const char *p = s; *p; p++) {
        if (!((*p >= 'a' && *p <= 'z') || (*p >= 'A' && *p <= 'Z') ||
              (*p >= '0' && *p <= '9') || *p == '.' || *p == '-' || *p == ':')) return false;
    }
    return true;
}

static bool valid_search_query(const char *s) {
    if (!s || !*s || strlen(s) > 128 || s[0] == '-') return false;
    for (const char *p = s; *p; p++) {
        if (!((*p >= 'a' && *p <= 'z') || (*p >= 'A' && *p <= 'Z') ||
              (*p >= '0' && *p <= '9') || *p == '.' || *p == '_' || *p == '-' ||
              *p == '/' || *p == ':' || *p == '@' || *p == '+')) return false;
    }
    return true;
}

int main(int argc, char **argv) {
    if (argc < 2) fail("usage: bloodcp-podman ps|pods|images|info|search|logs|start|stop|restart|pause|unpause|kill|rm|run|pod-create|pod-... ...");
    const char *cmd = argv[1];
    char *args[MAX_ARGS];
    int n = 0;
    args[n++] = "podman";
    if (strcmp(cmd, "ps") == 0 && argc == 2) {
        args[n++] = "ps"; args[n++] = "-a"; args[n++] = "--format"; args[n++] = "json";
    } else if (strcmp(cmd, "pods") == 0 && argc == 2) {
        args[n++] = "pod"; args[n++] = "ps"; args[n++] = "--format"; args[n++] = "json";
    } else if (strcmp(cmd, "images") == 0 && argc == 2) {
        args[n++] = "images"; args[n++] = "--format"; args[n++] = "json";
    } else if (strcmp(cmd, "info") == 0 && argc == 2) {
        args[n++] = "info"; args[n++] = "--format"; args[n++] = "json";
    } else if (strcmp(cmd, "networks") == 0 && argc == 2) {
        args[n++] = "network"; args[n++] = "ls"; args[n++] = "--format"; args[n++] = "json";
    } else if (strcmp(cmd, "volumes") == 0 && argc == 2) {
        args[n++] = "volume"; args[n++] = "ls"; args[n++] = "--format"; args[n++] = "json";
    } else if (strcmp(cmd, "search") == 0 && argc == 5) {
        const char *registry = argv[2];
        const char *query = argv[3];
        if (!valid_registry(registry)) fail("invalid registry");
        if (!valid_search_query(query)) fail("invalid search query");
        char *end = NULL;
        long limit = strtol(argv[4], &end, 10);
        if (!end || *end || limit < 1 || limit > 50) fail("invalid search limit");
        char limitbuf[32];
        snprintf(limitbuf, sizeof(limitbuf), "%ld", limit);
        char term[512];
        int written;
        if (strcmp(registry, "-") == 0) {
            written = snprintf(term, sizeof(term), "%s", query);
        } else {
            written = snprintf(term, sizeof(term), "%s/%s", registry, query);
        }
        if (written < 0 || (size_t)written >= sizeof(term)) fail("search term too long");
        args[n++] = "search"; args[n++] = "--format"; args[n++] = "json";
        args[n++] = "--limit"; args[n++] = limitbuf; args[n++] = term;
    } else if (strcmp(cmd, "pull") == 0 && argc == 3) {
        if (!valid_image_ref(argv[2])) fail("invalid image reference");
        args[n++] = "pull"; args[n++] = argv[2];
    } else if (strcmp(cmd, "rmi") == 0 && argc == 3) {
        if (!valid_image_ref(argv[2])) fail("invalid image reference");
        args[n++] = "rmi"; args[n++] = argv[2];
    } else if (strcmp(cmd, "logs") == 0 && argc == 4) {
        if (!valid_id(argv[2])) fail("invalid container id");
        char *end = NULL;
        long tail = strtol(argv[3], &end, 10);
        if (!end || *end || tail < 1 || tail > 2000) fail("invalid log tail");
        char tailbuf[32];
        snprintf(tailbuf, sizeof(tailbuf), "%ld", tail);
        args[n++] = "logs"; args[n++] = "--tail"; args[n++] = tailbuf; args[n++] = argv[2];
    } else if ((strcmp(cmd, "start") == 0 || strcmp(cmd, "stop") == 0 ||
                strcmp(cmd, "restart") == 0 || strcmp(cmd, "pause") == 0 ||
                strcmp(cmd, "unpause") == 0 || strcmp(cmd, "kill") == 0 ||
                strcmp(cmd, "rm") == 0) && argc == 3) {
        if (!valid_id(argv[2])) fail("invalid container id");
        args[n++] = (char *)cmd;
        if (strcmp(cmd, "rm") == 0) args[n++] = "-f";
        args[n++] = argv[2];
    } else if (strcmp(cmd, "run") == 0 && argc >= 6) {
        if (!argv[2][0] || strlen(argv[2]) > 256) fail("invalid image");
        if (strcmp(argv[3], "-") != 0 && !valid_id(argv[3])) fail("invalid container name");
        if (strcmp(argv[4], "-") != 0 && !valid_ports(argv[4])) fail("invalid port specification");
        if (strcmp(argv[5], "-") != 0 && !valid_id(argv[5])) fail("invalid pod name");
        n = 0;
        args[n++] = "podman"; args[n++] = "run"; args[n++] = "-d";
        if (strcmp(argv[3], "-") != 0) { args[n++] = "--name"; args[n++] = argv[3]; }
        if (strcmp(argv[4], "-") != 0) {
            /* copy port list because strtok writes NULs */
            char *ports = strdup(argv[4]);
            if (!ports) fail("out of memory");
            char *save = NULL;
            for (char *tok = strtok_r(ports, ",", &save); tok; tok = strtok_r(NULL, ",", &save)) {
                if (!*tok) continue;
                if (n + 2 >= MAX_ARGS - 6) fail("too many ports");
                args[n++] = "-p"; args[n++] = tok;
            }
        }
        if (strcmp(argv[5], "-") != 0) { args[n++] = "--pod"; args[n++] = argv[5]; }
        args[n++] = argv[2];
        for (int i = 6; i < argc; i++) {
            if (n + 2 >= MAX_ARGS) fail("too many arguments");
            args[n++] = argv[i];
        }
    } else if (strcmp(cmd, "pod-create") == 0 && argc == 4) {
        if (!valid_id(argv[2])) fail("invalid pod name");
        if (strcmp(argv[3], "-") != 0 && !valid_ports(argv[3])) fail("invalid port specification");
        args[n++] = "pod"; args[n++] = "create"; args[n++] = "--name"; args[n++] = argv[2];
        if (strcmp(argv[3], "-") != 0) {
            char *ports = strdup(argv[3]);
            if (!ports) fail("out of memory");
            char *save = NULL;
            for (char *tok = strtok_r(ports, ",", &save); tok; tok = strtok_r(NULL, ",", &save)) {
                if (!*tok) continue;
                if (n + 2 >= MAX_ARGS - 2) fail("too many ports");
                args[n++] = "-p"; args[n++] = tok;
            }
        }
    } else if ((strcmp(cmd, "pod-start") == 0 || strcmp(cmd, "pod-stop") == 0 ||
                strcmp(cmd, "pod-restart") == 0 || strcmp(cmd, "pod-pause") == 0 ||
                strcmp(cmd, "pod-unpause") == 0 || strcmp(cmd, "pod-kill") == 0 ||
                strcmp(cmd, "pod-rm") == 0) && argc == 3) {
        if (!valid_id(argv[2])) fail("invalid pod id");
        const char *sub = cmd + 4;
        args[n++] = "pod"; args[n++] = (char *)sub;
        if (strcmp(sub, "rm") == 0) args[n++] = "-f";
        args[n++] = argv[2];
    } else {
        fail("invalid command or arguments");
    }
    args[n] = NULL;
    return exec_podman(args);
}
