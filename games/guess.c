#include <stdio.h>
#include <stdlib.h>
#include <time.h>

int main(void) {
    srand(time(NULL));
    int secret = rand() % 100 + 1;
    int guess, tries = 0;

    printf("I'm thinking of a number between 1 and 100.\n");

    do {
        printf("Your guess: ");
        scanf("%d", &guess);
        tries++;
        if (guess < secret) printf("Too low!\n");
        else if (guess > secret) printf("Too high!\n");
    } while (guess != secret);

    printf("You got it in %d tries!\n", tries);
    return 0;
}
