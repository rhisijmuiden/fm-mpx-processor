/*
 * LD_PRELOAD shim for the Thimeo MicroMPX encoder.
 *
 * The Linux encoder always opens its web interface on port 8080 and has no
 * command line option to change that. PILOT already uses 8080, so this shim
 * rewrites a bind() on port 8080 to MMPX_WEB_PORT (default 8571). Nothing
 * else is touched.
 *
 * Build: gcc -O2 -shared -fPIC -o portshim.so portshim.c -ldl
 */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdlib.h>
#include <string.h>
#include <netinet/in.h>
#include <sys/socket.h>

int bind(int fd, const struct sockaddr *a, socklen_t l) {
  static int (*real)(int, const struct sockaddr *, socklen_t);
  if (!real) real = dlsym(RTLD_NEXT, "bind");
  const char *p = getenv("MMPX_WEB_PORT");
  int to = p ? atoi(p) : 8571;
  if (a && a->sa_family == AF_INET && l >= sizeof(struct sockaddr_in)) {
    struct sockaddr_in s; memcpy(&s, a, sizeof s);
    if (ntohs(s.sin_port) == 8080) { s.sin_port = htons(to); return real(fd, (struct sockaddr *)&s, sizeof s); }
  } else if (a && a->sa_family == AF_INET6 && l >= sizeof(struct sockaddr_in6)) {
    struct sockaddr_in6 s; memcpy(&s, a, sizeof s);
    if (ntohs(s.sin6_port) == 8080) { s.sin6_port = htons(to); return real(fd, (struct sockaddr *)&s, sizeof s); }
  }
  return real(fd, a, l);
}
