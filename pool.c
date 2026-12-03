#include "pool.h"

#include <stdint.h>
#include <stdlib.h>
#include <string.h>

/* a * b 是否溢出 */
static int mul_overflow(size_t a, size_t b, size_t *out)
{
    if (a != 0 && b > SIZE_MAX / a)
        return 1;
    *out = a * b;
    return 0;
}

int pool_init(pool_t *pool, size_t obj_size, size_t capacity)
{
    if (pool == NULL || obj_size == 0 || capacity == 0)
        return POOL_EINVAL;

    /* 槽位至少能容纳一个指针(空闲链表), 且按 max_align_t 对齐,
     * 保证返回的指针满足任意类型的对齐要求. */
    size_t align = _Alignof(max_align_t);
    if (align < sizeof(void *))
        align = sizeof(void *);

    size_t slot = obj_size;
    if (slot < sizeof(void *))
        slot = sizeof(void *);
    if (slot % align != 0) {
        size_t pad = align - (slot % align);
        if (slot > SIZE_MAX - pad)
            return POOL_EINVAL;
        slot += pad;
    }

    size_t total = 0;
    if (mul_overflow(slot, capacity, &total))
        return POOL_EINVAL;

    unsigned char *used = calloc(capacity, sizeof *used);
    if (used == NULL)
        return POOL_EINVAL;

    void *slab = NULL;
    if (posix_memalign(&slab, align, total) != 0) {
        free(used);
        return POOL_EINVAL;
    }
    memset(slab, 0, total);

    pool->slab      = slab;
    pool->obj_size  = obj_size;
    pool->slot_size = slot;
    pool->capacity  = capacity;
    pool->in_use    = 0;
    pool->free_head = NULL;
    pool->used      = used;
    pool->initialized = 0;

    /* 自尾向头串成空闲链表 */
    for (size_t i = capacity; i > 0; --i) {
        void *obj = (char *)slab + (i - 1) * slot;
        *(void **)obj = pool->free_head;
        pool->free_head = obj;
    }

    if (pthread_mutex_init(&pool->lock, NULL) != 0) {
        free(slab);
        free(used);
        pool->slab = NULL;
        pool->used = NULL;
        pool->free_head = NULL;
        return POOL_EINVAL;
    }

    pool->initialized = 1;
    return POOL_OK;
}

void *pool_alloc(pool_t *pool)
{
    if (pool == NULL || !pool->initialized)
        return NULL;

    pthread_mutex_lock(&pool->lock);

    void *obj = pool->free_head;
    if (obj != NULL) {
        pool->free_head = *(void **)obj;
        size_t idx = (size_t)((char *)obj - (char *)pool->slab) / pool->slot_size;
        pool->used[idx] = 1;
        pool->in_use++;
    }

    pthread_mutex_unlock(&pool->lock);
    return obj;
}

int pool_free(pool_t *pool, void *obj)
{
    if (pool == NULL || !pool->initialized || obj == NULL)
        return POOL_EINVAL;

    uintptr_t base = (uintptr_t)pool->slab;
    uintptr_t addr = (uintptr_t)obj;
    if (addr < base)
        return POOL_EINVAL;

    int rc = POOL_OK;

    pthread_mutex_lock(&pool->lock);

    uintptr_t end = base + pool->slot_size * pool->capacity;
    if (addr >= end) {
        rc = POOL_EINVAL;          /* 指针不在本池范围内 */
        goto done;
    }

    size_t offset = (size_t)(addr - base);
    if (offset % pool->slot_size != 0) {
        rc = POOL_EINVAL;          /* 未对齐到槽位边界, 不是合法对象指针 */
        goto done;
    }

    size_t idx = offset / pool->slot_size;
    if (pool->used[idx] == 0) {
        rc = POOL_EDOUBLE;         /* 该槽位本就空闲 => 重复释放 */
        goto done;
    }

    pool->used[idx] = 0;
    if (pool->in_use > 0)
        pool->in_use--;
    *(void **)obj = pool->free_head;
    pool->free_head = obj;

done:
    pthread_mutex_unlock(&pool->lock);
    return rc;
}

void pool_destroy(pool_t *pool)
{
    if (pool == NULL || !pool->initialized)
        return;

    pthread_mutex_lock(&pool->lock);
    free(pool->used);
    free(pool->slab);
    pool->used      = NULL;
    pool->slab      = NULL;
    pool->free_head = NULL;
    pool->in_use    = 0;
    pool->capacity  = 0;
    pool->initialized = 0;
    pthread_mutex_unlock(&pool->lock);

    pthread_mutex_destroy(&pool->lock);
}

size_t pool_capacity(const pool_t *pool)
{
    return (pool != NULL && pool->initialized) ? pool->capacity : 0;
}

size_t pool_in_use(const pool_t *pool)
{
    return (pool != NULL && pool->initialized) ? pool->in_use : 0;
}
