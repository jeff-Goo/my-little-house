/*
 * test_pool.c - 对象池测试
 *
 * 阶段一: 多线程压测 (8 线程 x 10,000 次 alloc/free), 验证:
 *   - 无死锁 (全部线程正常退出)
 *   - 对象内容写读一致
 *   - 无重复释放误报
 * 阶段二: 单线程边界校验:
 *   - double-free 必须返回 POOL_EDOUBLE 且不破坏池状态
 *   - 外来指针 / 未对齐指针 / NULL 必须返回 POOL_EINVAL
 *   - 池耗尽后 alloc 返回 NULL, 全部归还后可再次用满 (无泄漏)
 *   - pool_destroy 可安全重复调用
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <pthread.h>
#include <stdatomic.h>

#include "pool.h"

#define THREADS      8
#define ITERS        10000
#define OBJ_SIZE     64
#define CAPACITY     32       /* 池容量, 多线程下竞争明显 */

typedef struct {
    unsigned char data[OBJ_SIZE];
} obj_t;

static pool_t g_pool;
static atomic_int g_failures;

static void check(int cond, const char *what)
{
    if (!cond) {
        fprintf(stderr, "FAIL: %s\n", what);
        atomic_fetch_add(&g_failures, 1);
    }
}

static void *worker(void *arg)
{
    int tid = (int)(intptr_t)arg;
    int local_fail = 0;

    for (int i = 0; i < ITERS; i++) {
        obj_t *p = pool_alloc(&g_pool);
        if (p == NULL) {
            fprintf(stderr, "[thread %d] iter %d: pool unexpectedly exhausted\n",
                    tid, i);
            local_fail++;
            continue;
        }

        unsigned char fill = (unsigned char)((tid * 7u + (unsigned)i) & 0xFFu);
        memset(p->data, fill, OBJ_SIZE);
        for (int j = 0; j < OBJ_SIZE; j++) {
            if (p->data[j] != fill) {
                fprintf(stderr, "[thread %d] iter %d: data mismatch at byte %d\n",
                        tid, i, j);
                local_fail++;
                break;
            }
        }

        int rc = pool_free(&g_pool, p);
        if (rc != POOL_OK) {
            fprintf(stderr, "[thread %d] iter %d: pool_free returned %d\n",
                    tid, i, rc);
            local_fail++;
        }
    }

    atomic_fetch_add(&g_failures, local_fail);
    return NULL;
}

static void stress_phase(void)
{
    pthread_t tids[THREADS];

    for (int t = 0; t < THREADS; t++) {
        if (pthread_create(&tids[t], NULL, worker, (void *)(intptr_t)t) != 0) {
            fprintf(stderr, "FAIL: pthread_create[%d]\n", t);
            atomic_fetch_add(&g_failures, 1);
            /* 只 join 已创建成功的线程 */
            for (int k = 0; k < t; k++)
                pthread_join(tids[k], NULL);
            return;
        }
    }

    for (int t = 0; t < THREADS; t++)
        pthread_join(tids[t], NULL);

    check(pool_in_use(&g_pool) == 0, "stress phase leaked objects");
}

static void correctness_phase(void)
{
    /* double-free: 首次释放成功, 再次释放必须被识别 */
    obj_t *p = pool_alloc(&g_pool);
    check(p != NULL, "alloc for double-free test");
    if (p != NULL) {
        check(pool_free(&g_pool, p) == POOL_OK, "first free should succeed");
        check(pool_free(&g_pool, p) == POOL_EDOUBLE,
              "second free must return POOL_EDOUBLE");
        check(pool_in_use(&g_pool) == 0,
              "double-free attempt must not change in_use");
    }

    /* 非法指针: NULL / 外来指针 / 未对齐指针 */
    check(pool_free(&g_pool, NULL) == POOL_EINVAL, "free(NULL) must be EINVAL");
    int foreign = 0;
    check(pool_free(&g_pool, &foreign) == POOL_EINVAL,
          "foreign pointer must be EINVAL");
    if (p != NULL) {
        check(pool_free(&g_pool, (char *)p + 1) == POOL_EINVAL,
              "misaligned pointer must be EINVAL");
    }

    /* 池耗尽: 所有槽位可分配, 再分配返回 NULL, 归还后恢复 */
    obj_t *slots[CAPACITY];
    size_t got = 0;
    for (size_t i = 0; i < CAPACITY; i++) {
        slots[i] = pool_alloc(&g_pool);
        if (slots[i] == NULL)
            break;
        got++;
    }
    check(got == CAPACITY, "pool did not hand out exactly capacity objects");
    check(pool_in_use(&g_pool) == CAPACITY, "in_use must equal capacity");
    check(pool_alloc(&g_pool) == NULL,
          "alloc beyond capacity must return NULL");

    for (size_t i = 0; i < got; i++)
        check(pool_free(&g_pool, slots[i]) == POOL_OK, "free during refill");
    check(pool_in_use(&g_pool) == 0, "in_use must be 0 after freeing all");
}

int main(void)
{
    printf("pool_test: %d threads x %d iters, obj_size=%d, capacity=%d\n",
           THREADS, ITERS, OBJ_SIZE, CAPACITY);

    if (pool_init(&g_pool, sizeof(obj_t), CAPACITY) != POOL_OK) {
        fprintf(stderr, "FAIL: pool_init\n");
        return EXIT_FAILURE;
    }
    check(pool_capacity(&g_pool) == CAPACITY, "pool_capacity mismatch");

    stress_phase();
    correctness_phase();

    pool_destroy(&g_pool);
    pool_destroy(&g_pool);   /* 重复销毁必须是安全的空操作 */

    int fails = atomic_load(&g_failures);
    if (fails == 0) {
        printf("ALL TESTS PASSED\n");
        return EXIT_SUCCESS;
    }
    fprintf(stderr, "%d check(s) FAILED\n", fails);
    return EXIT_FAILURE;
}
