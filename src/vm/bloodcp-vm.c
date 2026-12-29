/* BloodCP Virtual Machines helper launcher.
 *
 * The SELinux domain transition is attached to this small executable
 * (bloodcp_helper_exec_t -> unconfined_service_t). It then execs the Python
 * implementation with isolated mode so the root-owned system interpreter and
 * libvirt bindings are used without user-site injection.
 */
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

int main(int argc, char **argv) {
    const char *script = "/usr/local/libexec/bloodcp-vm.py";
    char **args = calloc((size_t)argc + 4, sizeof(char *));
    if (!args) {
        perror("calloc");
        return 1;
    }
    int n = 0;
    args[n++] = "/usr/bin/python3";
    args[n++] = "-I";
    args[n++] = (char *)script;
    for (int i = 1; i < argc; i++) {
        args[n++] = argv[i];
    }
    args[n] = NULL;
    execv("/usr/bin/python3", args);
    perror("execv python3");
    return 127;
}
