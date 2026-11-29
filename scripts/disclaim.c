// **起動するアプリに、起動した側の責任を引き継がせずに起動する**（依頼 760・`scripts/cal-electron.sh`）。
//
//     disclaim <実行ファイル> 引数…
//
// macOS は、予定表への許可を、どのアプリの責任で動いているかによって確認する。端末から
// 起動したアプリは、起動した側（端末や、端末を動かしているアプリ）の責任を引き継ぐ。
// このため、試験用の Electron に理由の文を追加しても、許可を確認される対象は起動した側になる。
// この道具で責任を引き継がずに起動すると、試験用の Electron 自身の名前で許可が確認される。
#include <dlfcn.h>
#include <spawn.h>
#include <stdio.h>
#include <sys/wait.h>

extern char **environ;

int main(int argc, char **argv) {
    if (argc < 2) {
        fprintf(stderr, "起動する実行ファイルのパスを指定してください\n");
        return 2;
    }
    posix_spawnattr_t attr;
    posix_spawnattr_init(&attr);
    // 責任を引き継がずに起動するための関数を取得する。公開されていない関数なので、名前で探す。
    int (*disclaim)(posix_spawnattr_t *, int) =
        (int (*)(posix_spawnattr_t *, int))dlsym(RTLD_DEFAULT, "responsibility_spawnattrs_setdisclaim");
    if (!disclaim) {
        fprintf(stderr, "この macOS には、責任を引き継がずに起動するための関数がありません\n");
        return 3;
    }
    disclaim(&attr, 1);
    pid_t pid;
    if (posix_spawn(&pid, argv[1], NULL, &attr, argv + 1, environ) != 0) {
        fprintf(stderr, "起動できませんでした: %s\n", argv[1]);
        return 4;
    }
    int status = 0;
    waitpid(pid, &status, 0);
    return WIFEXITED(status) ? WEXITSTATUS(status) : 1;
}
