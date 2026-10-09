// Runs the Kolnoa engine (Node.js, nodejs-mobile) on the calling thread: Engine.kt starts it on a background thread
// once per process. stdout / stderr go to logcat under "KolnoaEngine".
#include <jni.h>
#include <android/log.h>
#include <pthread.h>
#include <unistd.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "node.h"

static int pipes[2][2];

static void *pump(void *arg) {
    int which = (int)(intptr_t)arg;
    char buf[2048];
    ssize_t n;
    while ((n = read(pipes[which][0], buf, sizeof buf - 1)) > 0) {
        if (buf[n - 1] == '\n') --n;
        buf[n] = 0;
        __android_log_write(which ? ANDROID_LOG_WARN : ANDROID_LOG_INFO, "KolnoaEngine", buf);
    }
    return nullptr;
}

static void redirect(int fd, int which) {
    setvbuf(which ? stderr : stdout, nullptr, _IONBF, 0);
    pipe(pipes[which]);
    dup2(pipes[which][1], fd);
    pthread_t t;
    pthread_create(&t, nullptr, pump, (void *)(intptr_t)which);
    pthread_detach(t);
}

extern "C" JNIEXPORT jint JNICALL
Java_com_kolnoa_app_engine_Engine_runNode(JNIEnv *env, jobject, jobjectArray args, jobjectArray vars) {
    for (jsize i = 0; i + 1 < env->GetArrayLength(vars); i += 2) {
        auto k = (jstring)env->GetObjectArrayElement(vars, i), v = (jstring)env->GetObjectArrayElement(vars, i + 1);
        const char *ks = env->GetStringUTFChars(k, nullptr), *vs = env->GetStringUTFChars(v, nullptr);
        setenv(ks, vs, 1);
        env->ReleaseStringUTFChars(k, ks);
        env->ReleaseStringUTFChars(v, vs);
    }
    // libuv wants argv in one contiguous block.
    std::vector<std::string> list;
    for (jsize i = 0; i < env->GetArrayLength(args); i++) {
        auto a = (jstring)env->GetObjectArrayElement(args, i);
        const char *s = env->GetStringUTFChars(a, nullptr);
        list.emplace_back(s);
        env->ReleaseStringUTFChars(a, s);
    }
    size_t size = 0;
    for (auto &s : list) size += s.size() + 1;
    char *block = (char *)calloc(size, 1);
    std::vector<char *> argv;
    char *p = block;
    for (auto &s : list) { memcpy(p, s.c_str(), s.size() + 1); argv.push_back(p); p += s.size() + 1; }

    redirect(STDOUT_FILENO, 0);
    redirect(STDERR_FILENO, 1);
    int code = node::Start((int)argv.size(), argv.data());
    free(block);
    return code;
}
