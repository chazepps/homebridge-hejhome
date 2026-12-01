export function estimateAccuracy(measurementType: number, max: number) {
  return { measurementType, measured: false, minMeasuredValue: 0, maxMeasuredValue: max,
    accuracyRanges: [{ rangeMin: 0, rangeMax: max, fixedMax: max }] };
}
