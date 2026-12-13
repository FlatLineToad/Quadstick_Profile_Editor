/* Harness of the `firmware_contract.rs` test: the REAL reader of the firmware (`qs_load`, from firmware/core)
 * over one or several CSV profiles, without prefs.csv (with `--prefs`, see `prefs_mode`, with one). It is compiled with the .c files of firmware/core; nothing is installed.
 *
 * Each argument is a profile. For each one it prints a line:
 *   <n_rows> <skipped> <flags> <mode_settings> <n_modes> <ignored_modes> <mode_n[0]> ... <mode_n[n_modes-1]>
 * (`n_rows` and `skipped` of all modes, the QS_E_* mask and `mode_settings` of `qs_load`: a row that sets a preference for
 * its mode, with a valid value, is in neither of the first two; then the Profile sheets loaded as modes, the ones beyond
 * the 16th, and the rows loaded in each mode, without its preferences). The first four come first so that a reader of
 * the old four-number line still parses it. The test compares the rows it runs (`n_rows` + `mode_settings`) and the ones
 * it skips with what the app says about the same rows (`import_profile`: supported and unsupported), and the modes one by
 * one with the report's. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "qs_run.h"

#define MAX_PROFILE (1 << 16)

static char *read_file(const char *path, size_t *n)
{
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    char *b = malloc(MAX_PROFILE);
    if (!b) { fclose(f); return NULL; }
    *n = fread(b, 1, MAX_PROFILE - 1, f);
    b[*n] = 0;
    fclose(f);
    return b;
}

/* With `--prefs PREFS PROFILE...` each profile is loaded with that prefs.csv (`-` = none) and the line is instead
 * <sip_puff_threshold_soft> <sip_puff_threshold> <sip_puff_maximum> <sip_puff_delay_soft> <flags>: the preferences the
 * firmware leaves, to compare with the values the app shows. */
static int prefs_mode(int argc, char **argv)
{
    static qs_run_t r;
    size_t pn = 0;
    char *prefs = NULL;
    if (argc < 3) return 2;
    if (argv[2][0] != '-' || argv[2][1]) {
        prefs = read_file(argv[2], &pn);
        if (!prefs) { printf("ERROR cannot read %s\n", argv[2]); return 2; }
    }
    for (int i = 3; i < argc; i++) {
        size_t n = 0;
        char *text = read_file(argv[i], &n);
        if (!text) { printf("ERROR cannot read %s\n", argv[i]); free(prefs); return 2; }
        int flags = qs_load(&r, prefs, pn, text, n);
        printf("%d %d %d %d %d\n", r.prefs.sip_puff_threshold_soft, r.prefs.sip_puff_threshold, r.prefs.sip_puff_maximum,
               r.prefs.sip_puff_delay_soft, flags);
        free(text);
    }
    free(prefs);
    return 0;
}

int main(int argc, char **argv)
{
    static qs_run_t r;                       /* large: 128 rows */
    if (argc > 1 && !strcmp(argv[1], "--prefs")) return prefs_mode(argc, argv);
    for (int i = 1; i < argc; i++) {
        size_t n = 0;
        char *text = read_file(argv[i], &n);
        if (!text) { printf("ERROR cannot read %s\n", argv[i]); return 2; }
        int flags = qs_load(&r, NULL, 0, text, n);
        printf("%d %d %d %d %d %d", r.n_rows, r.skipped, flags, r.mode_settings, r.n_modes, r.ignored_modes);
        for (int m = 0; m < r.n_modes; m++) printf(" %d", r.mode_n[m]);
        printf("\n");
        free(text);
    }
    return 0;
}
