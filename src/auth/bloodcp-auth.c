/*
 * bloodcp-auth: PAM credential check for the BloodCP web console.
 *
 * Reads NUL-separated username and password from stdin (no arguments, no
 * environment), authenticates against the "bloodcp" PAM service and exits
 * 0 only when both pam_authenticate and pam_acct_mgmt succeed.
 * Nothing secret is written to stdout, stderr, argv or the environment.
 */
#define _GNU_SOURCE
#include <security/pam_appl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

struct conv_data {
    const char *user;
    const char *password;
};

static int converse(int n, const struct pam_message **msg, struct pam_response **resp, void *data) {
    struct conv_data *cd = data;
    if (n <= 0 || !msg || !resp) return PAM_CONV_ERR;
    struct pam_response *r = calloc((size_t)n, sizeof(*r));
    if (!r) return PAM_BUF_ERR;
    for (int i = 0; i < n; i++) {
        switch (msg[i]->msg_style) {
        case PAM_PROMPT_ECHO_OFF:
            r[i].resp = strdup(cd->password);
            if (!r[i].resp) goto fail;
            break;
        case PAM_PROMPT_ECHO_ON:
            r[i].resp = strdup(cd->user);
            if (!r[i].resp) goto fail;
            break;
        case PAM_ERROR_MSG:
        case PAM_TEXT_INFO:
            r[i].resp = NULL;
            break;
        default:
            goto fail;
        }
    }
    *resp = r;
    return PAM_SUCCESS;
fail:
    for (int j = 0; j < n; j++) free(r[j].resp);
    free(r);
    return PAM_CONV_ERR;
}

int main(void) {
    char buf[8192];
    size_t len = 0;
    while (len < sizeof(buf) - 1) {
        ssize_t n = read(STDIN_FILENO, buf + len, sizeof(buf) - 1 - len);
        if (n < 0) return 2;
        if (n == 0) break;
        len += (size_t)n;
    }
    buf[len] = '\0';
    char *sep = memchr(buf, '\0', len);
    if (sep == NULL) {
        memset(buf, 0, sizeof(buf));
        return 2;
    }
    char *user = buf;
    char *password = sep + 1;
    if (*user == '\0') {
        memset(buf, 0, sizeof(buf));
        return 2;
    }

    struct conv_data cd = { .user = user, .password = password };
    struct pam_conv pc = { .conv = converse, .appdata_ptr = &cd };
    pam_handle_t *pamh = NULL;
    int rc = pam_start("bloodcp", user, &pc, &pamh);
    if (rc == PAM_SUCCESS) rc = pam_authenticate(pamh, PAM_SILENT);
    if (rc == PAM_SUCCESS) rc = pam_acct_mgmt(pamh, PAM_SILENT);
    if (pamh != NULL) pam_end(pamh, rc);
    memset(buf, 0, sizeof(buf));

    if (rc != PAM_SUCCESS) return 1;
    fputs("ok\n", stdout);
    return 0;
}
