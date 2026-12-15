export type JobKey = "system.monitor" | "system.cleanup" | "system.backup";
export type JobStatus = "IDLE" | "RUNNING" | "DISABLED";
export type RunStatus = "RUNNING" | "SUCCEEDED" | "FAILED" | "TIMED_OUT";
export type JobOperation = "enable" | "disable" | "run" | "interval";
export type JobResult =
  | "INVALID"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "STALE"
  | "BUSY"
  | "DISABLED"
  | "ALREADY_DUE"
  | "NO_WORKER"
  | "UNCHANGED"
  | "APPLIED";
export interface QueryPort {
  query(sql: string, args: unknown[]): Promise<{ rows: unknown[] }>;
}
export interface Job {
  jobKey: JobKey;
  status: JobStatus;
  intervalMs: number;
  nextRunAt: Date;
  lastRunAt: Date | null;
  lastFinishedAt: Date | null;
  lastSuccessAt: Date | null;
  leaseOwner: string | null;
  leaseExpiresAt: Date | null;
  fencingToken: string;
  consecutiveFails: number;
  updatedAt: Date;
  due: boolean;
  leaseExpired: boolean;
}
export interface Worker {
  workerId: string;
  instance: string;
  pid: number;
  status: string;
  lastBeatAt: Date;
  active: boolean;
  instanceId: string | null;
  jobKeys: JobKey[];
}
export interface Counts {
  succeeded: string;
  failed: string;
  timedout: string;
  running: string;
}
export interface Stats extends Counts {
  jobKey: JobKey;
  averageMs: string | null;
}
export interface Trend extends Counts {
  day: string;
}
export interface Run {
  jobKey: JobKey;
  fencingToken: string;
  instanceId: string;
  status: RunStatus;
  startedAt: Date;
  finishedAt: Date | null;
  durationMs: string | null;
  errorCode: string | null;
}
export interface AuditValue {
  status: JobStatus;
  intervalMs: number;
  nextRunAt: string;
  fencingToken: string;
}
export interface Audit {
  id: string;
  jobKey: JobKey;
  actorId: string;
  operation: JobOperation;
  beforeJson: AuditValue;
  afterJson: AuditValue;
  createdAt: Date;
}
export interface HistoryFilters {
  jobKey: JobKey | null;
  status: RunStatus | null;
  page: number;
}
export const jobKeys: readonly JobKey[];
export const runStatuses: readonly RunStatus[];
export function isJobKey(value: unknown): value is JobKey;
export function isSchedulerAdmin(
  user: { role?: string | null; banned?: boolean | null } | null | undefined,
): boolean;
export function jobVersion(job: Job): string;
export function minJobInterval(key: JobKey): number;
export function parseJobCommand(
  input: unknown,
): { jobKey: JobKey; operation: JobOperation; version: string; intervalMs: number | null } | null;
export function parseHistoryFilters(input?: {
  job?: unknown;
  status?: unknown;
  page?: unknown;
}): HistoryFilters | null;
export function changeSchedulerJob(
  tx: QueryPort,
  actor: { userId: string; sessionId: string },
  input: unknown,
): Promise<JobResult>;
export function getSchedulerJobs(db: QueryPort): Promise<Job[]>;
export function getSchedulerWorkers(db: QueryPort): Promise<Worker[]>;
export function getSchedulerStats(db: QueryPort): Promise<Stats[]>;
export function getSchedulerTrend(db: QueryPort): Promise<Trend[]>;
export function getSchedulerRuns(
  db: QueryPort,
  filters: HistoryFilters,
): Promise<{ items: Run[]; hasNext: boolean }>;
export function getSchedulerAudits(db: QueryPort, jobKey?: JobKey | null): Promise<Audit[]>;
