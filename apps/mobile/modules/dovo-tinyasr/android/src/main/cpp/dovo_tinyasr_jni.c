#include <jni.h>
#include <stdint.h>
#include <string.h>
#include "DovoTinyAsrBridge.h"

JNIEXPORT jlong JNICALL
Java_expo_modules_dovotinyasr_TinyAsrNative_createSession(
    JNIEnv *env,
    jclass clazz,
    jstring jBundled,
    jstring jUser,
    jstring jLang,
    jstring jAllowed,
    jint threads,
    jobjectArray jErrOut
) {
  (void)clazz;
  const char *bundled = jBundled ? (*env)->GetStringUTFChars(env, jBundled, NULL) : "";
  const char *user = jUser ? (*env)->GetStringUTFChars(env, jUser, NULL) : "";
  const char *lang = jLang ? (*env)->GetStringUTFChars(env, jLang, NULL) : "auto";
  const char *allowed = jAllowed ? (*env)->GetStringUTFChars(env, jAllowed, NULL) : "";
  char err_buf[512];
  err_buf[0] = '\0';

  DovoTinyAsrSession *session = dovo_tinyasr_session_create(
      bundled, user, lang, allowed, (int)threads, err_buf, sizeof(err_buf));

  if (jBundled) (*env)->ReleaseStringUTFChars(env, jBundled, bundled);
  if (jUser) (*env)->ReleaseStringUTFChars(env, jUser, user);
  if (jLang) (*env)->ReleaseStringUTFChars(env, jLang, lang);
  if (jAllowed) (*env)->ReleaseStringUTFChars(env, jAllowed, allowed);

  if (!session && jErrOut && (*env)->GetArrayLength(env, jErrOut) > 0) {
    (*env)->SetObjectArrayElement(env, jErrOut, 0, (*env)->NewStringUTF(env, err_buf));
  }
  return (jlong)(uintptr_t)session;
}

JNIEXPORT jstring JNICALL
Java_expo_modules_dovotinyasr_TinyAsrNative_feedSession(
    JNIEnv *env,
    jclass clazz,
    jlong handle,
    jshortArray jSamples,
    jint count,
    jobjectArray jErrOut
) {
  (void)clazz;
  DovoTinyAsrSession *session = (DovoTinyAsrSession *)(uintptr_t)handle;
  if (!session || !jSamples || count <= 0) return NULL;
  jshort *samples = (*env)->GetShortArrayElements(env, jSamples, NULL);
  if (!samples) return NULL;

  char out_buf[65536];
  char err_buf[512];
  out_buf[0] = '\0';
  err_buf[0] = '\0';
  int written = dovo_tinyasr_session_feed(
      session, (const int16_t *)samples, (size_t)count, out_buf, sizeof(out_buf), err_buf, sizeof(err_buf));
  (*env)->ReleaseShortArrayElements(env, jSamples, samples, JNI_ABORT);

  if (written > 0) {
    return (*env)->NewStringUTF(env, out_buf);
  }
  if (written < 0 && jErrOut && (*env)->GetArrayLength(env, jErrOut) > 0) {
    (*env)->SetObjectArrayElement(env, jErrOut, 0, (*env)->NewStringUTF(env, err_buf));
  }
  return NULL;
}

JNIEXPORT jstring JNICALL
Java_expo_modules_dovotinyasr_TinyAsrNative_finishSession(
    JNIEnv *env,
    jclass clazz,
    jlong handle,
    jobjectArray jErrOut
) {
  (void)clazz;
  DovoTinyAsrSession *session = (DovoTinyAsrSession *)(uintptr_t)handle;
  if (!session) return NULL;
  char out_buf[65536];
  char err_buf[512];
  out_buf[0] = '\0';
  err_buf[0] = '\0';
  int written = dovo_tinyasr_session_finish(
      session, out_buf, sizeof(out_buf), err_buf, sizeof(err_buf));
  if (written > 0) {
    return (*env)->NewStringUTF(env, out_buf);
  }
  if (written < 0 && jErrOut && (*env)->GetArrayLength(env, jErrOut) > 0) {
    (*env)->SetObjectArrayElement(env, jErrOut, 0, (*env)->NewStringUTF(env, err_buf));
  }
  return NULL;
}

JNIEXPORT void JNICALL
Java_expo_modules_dovotinyasr_TinyAsrNative_destroySession(
    JNIEnv *env,
    jclass clazz,
    jlong handle
) {
  (void)env;
  (void)clazz;
  DovoTinyAsrSession *session = (DovoTinyAsrSession *)(uintptr_t)handle;
  if (session) {
    dovo_tinyasr_session_destroy(session);
  }
}
