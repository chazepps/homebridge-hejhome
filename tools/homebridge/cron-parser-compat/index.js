import { CronExpressionParser } from 'cron-parser-v5';

// node-schedule 2.1.2 checks recurs or the old parser's private _endDate after each run.
export function parseExpression(expression, options) {
  const cron = CronExpressionParser.parse(expression, options);
  return { recurs: true, next: () => cron.next() };
}
