// **起動したものに、起動した側の責任を引き継がせない**（依頼 760・`scripts/cal-electron.sh`）。
//
//     disclaim <実行ファイル> 引数…
//
// macOS は、予定表への許可を「誰の責任で動いているか」で訊く。端末から起動した
// アプリは、起動した側（端末や、それを動かしているアプリ）の責任を引き継ぐので、
// 試験用の Electron に理由の文を足しても、許可を訊かれるのは起動した側になる。
// ここで責任を手放して起動すると、試験用の Electron が自分の名前で訊かれる。
#include <dlfcn.h>
#include <spawn.h>
#include <stdio.h>
#include <sys/wait.h>

extern char **environ;

int main(int argc, char **argv) {
    if (argc < 2) {
        fprintf(stderr, "起動する実行ファイルの道が要ります\n");
        return 2;
    }
    posix_spawnattr_t attr;
    posix_spawnattr_init(&attr);
    // 責任を手放して起動する口。公開されていないので、名前で探す。
    int (*disclaim)(posix_spawnattr_t *, int) =
        (int (*)(posix_spawnattr_t *, int))dlsym(RTLD_DEFAULT, "responsibility_spawnattrs_setdisclaim");
    if (!disclaim) {
        fprintf(stderr, "責任を手放す口がこの macOS にありません\n");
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
