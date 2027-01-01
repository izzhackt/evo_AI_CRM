/**
 * Число суммы для экранов (п. 50): «1 500», «1 500,50» — копейки всегда двумя знаками, тысячи неразрывным пробелом.
 * Валюту дописывает экран.
 */
export function amountNumber(value: number): string {
  return value.toLocaleString("ru-RU", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 });
}
