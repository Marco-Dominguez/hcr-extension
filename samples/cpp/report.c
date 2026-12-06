/* Utilidades en C puro. */
#include <stdio.h>

struct sale {
    const char *product;
    double amount;
};

static double sum_sales(const struct sale *sales, int n) {
    double total = 0;
    for (int i = 0; i < n; i++) total += sales[i].amount;
    return total;
}

void print_report(const struct sale *sales, int n) {
    printf("Total: %.2f\n", sum_sales(sales, n));
}
