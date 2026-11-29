
/**
 * Global Robotics
 * Server-side request time utility.
 *
 * Used for request-scoped business analytics
 * and operational task age calculations.
 *
 * Do not import this file into Client Components.
 */

export async function getServerTimestamp(): Promise<number> {
  return Date.now();
}
