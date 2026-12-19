// Leaf services for Core x86-64 programs. All pointers refer to immutable
// length-prefixed objects owned by this executable for its entire lifetime.
#include <stdint.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <inttypes.h>
#include <string.h>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

typedef uint64_t Word;
static Word arena[1048576];
static size_t used, written;

static _Noreturn void fail(const char *message) {
    fprintf(stderr, "GRAN: %s\n", message);
    exit(1);
}
void gran_overflow(void) { fail("Int overflow"); }
void gran_unsigned(void) { fail("unsigned overflow"); }
void gran_zero(void) { fail("division by zero"); }
void gran_depth(void) { fail("call depth exceeds 128"); }
void gran_limit(void) { fail("instruction budget exhausted"); }

static Word *allocate(Word count) {
    if (count >= sizeof arena / sizeof *arena - used) fail("aggregate budget exhausted");
    Word *p = arena + used;
    used += count + 1;
    p[0] = count;
    return p;
}
Word *gran_wrap(Word value, Word tag) {
    Word *p = allocate(1);
    p[0] = tag;
    p[1] = value;
    return p;
}
Word gran_extract(const Word *result, Word expected) {
    if (*result != expected) fail("invalid Result variant");
    return result[1];
}
Word *gran_pack(const Word *data, Word count) {
    Word *p = allocate(count);
    memcpy(p + 1, data, count * sizeof(Word));
    return p;
}
Word *gran_append(const Word *list, Word x) {
    Word *p = allocate(list[0] + 1);
    memcpy(p + 1, list + 1, list[0] * sizeof(Word));
    p[p[0]] = x;
    return p;
}
static int compare(const void *a, const void *b) {
    int64_t x = (int64_t)*(const Word *)a, y = (int64_t)*(const Word *)b;
    return (x > y) - (x < y);
}
Word *gran_set(const Word *list) {
    Word *p = gran_pack(list + 1, *list);
    qsort(p + 1, *p, sizeof(Word), compare);
    Word distinct = 0;
    for (Word i = 1; i <= *p; ++i) {
        if (!distinct || p[distinct] != p[i]) p[++distinct] = p[i];
    }
    p[0] = distinct;
    return p;
}
Word gran_contains(const Word *set, Word x) {
    return bsearch(&x, set + 1, *set, sizeof(Word), compare) != NULL;
}
Word *gran_insert(const Word *set, Word x) {
    Word *p = allocate(*set + 1);
    Word i = 1;
    while (i <= *set && compare(set + i, &x) < 0) {
        p[i] = set[i];
        ++i;
    }
    int exists = i <= *set && set[i] == x;
    p[i] = x;
    memcpy(p + i + !exists, set + i, (*set + 1 - i) * sizeof(Word));
    p[0] -= exists;
    return p;
}
Word gran_index(const Word *list, Word index) {
    if (index >= list[0]) fail("index out of bounds");
    return list[index + 1];
}
Word gran_equal(const Word *a, const Word *b) {
    return a[0] == b[0] && !memcmp(a + 1, b + 1, a[0]);
}
void gran_print(Word x, Word kind) {
    char buf[32];
    const void *data = buf;
    size_t n;
    switch (kind) {
        case 0: n = snprintf(buf, sizeof buf, "%" PRId64, (int64_t)x); break;
        case 1: n = snprintf(buf, sizeof buf, "%" PRIu64, x); break;
        case 2: data = x ? "true" : "false"; n = x ? 4 : 5; break;
        case 4:
        case 5: {
            double d;
            if (kind == 4) {
                float f;
                memcpy(&f, &x, sizeof f);
                d = f;
            } else {
                memcpy(&d, &x, sizeof d);
            }
            if (isnan(d)) strcpy(buf, "NaN");
            else if (isinf(d)) strcpy(buf, d < 0 ? "-inf" : "inf");
            else snprintf(buf, sizeof buf, "%.*g", kind == 4 ? 9 : 17, d);
            char *exp = strchr(buf, 'e');
            if (exp) {
                int power = atoi(exp + 1);
                snprintf(exp + 1, sizeof buf - (exp + 1 - buf), "%d", power);
            }
            n = strlen(buf);
            break;
        }
        default: {
            const Word *s = (const Word *)(uintptr_t)x;
            data = s + 1;
            n = *s;
        }
    }
    if (written + n + 1 > 1048576) fail("output exceeds 1 MiB");
    written += n + 1;
    if (fwrite(data, 1, n, stdout) != n || putchar('\n') == EOF) fail("output error");
}
extern void gran_entry(void);
int main(void) {
#ifdef _WIN32
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    gran_entry();
    return fflush(stdout) == EOF;
}
