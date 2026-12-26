#include <string.h>
#include <unistd.h>

int main(int argc, char **argv) {
    if (argc > 1 && strcmp(argv[1], "run") == 0) {
        volatile unsigned long long sink = 0;
        for (;;) {
            for (unsigned long long i = 0; i < 40000000ULL; i++) sink += i;
            usleep(5000);
        }
    }
    for (;;) pause();
    return 0;
}
