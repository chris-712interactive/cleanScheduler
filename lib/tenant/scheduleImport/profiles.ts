import { findHeaderIndex } from '@/lib/csv/parseCsv';
import { isHousecallJobsExport } from '@/lib/tenant/customerImport/profiles/housecallPro';
import {
  scheduleColumnReport,
  scheduleFieldMappings,
  suggestScheduleColumnMap,
} from '@/lib/tenant/scheduleImport/columnMap';
import type {
  ScheduleImportColumnMap,
  ScheduleImportFieldMapping,
  ScheduleImportSource,
} from '@/lib/tenant/scheduleImport/types';

export function isJobberVisitsExport(headers: string[]): boolean {
  return (
    findHeaderIndex(headers, 'Job #') >= 0 &&
    (findHeaderIndex(headers, 'Visit title') >= 0 ||
      findHeaderIndex(headers, 'Visit completed') >= 0 ||
      findHeaderIndex(headers, 'Scheduled duration') >= 0)
  );
}

export function isJobberRecurringExport(headers: string[]): boolean {
  return (
    findHeaderIndex(headers, 'Job #') >= 0 &&
    findHeaderIndex(headers, 'Visit frequency') >= 0 &&
    (findHeaderIndex(headers, 'Schedule start date') >= 0 ||
      findHeaderIndex(headers, 'Schedule end date') >= 0)
  );
}

export function detectScheduleImportSource(headers: string[]): ScheduleImportSource {
  if (isJobberRecurringExport(headers)) return 'jobber_recurring';
  if (isJobberVisitsExport(headers)) return 'jobber_visits';
  if (isHousecallJobsExport(headers)) return 'housecall_jobs';
  return 'generic';
}

export function sourceLabel(source: ScheduleImportSource): string {
  if (source === 'jobber_visits') return 'Jobber Visits';
  if (source === 'jobber_recurring') return 'Jobber Recurring jobs';
  if (source === 'housecall_jobs') return 'Housecall Pro jobs';
  return 'Spreadsheet';
}

export function mappingNoteFor(source: ScheduleImportSource): string {
  if (source === 'jobber_visits') {
    return 'This looks like a Jobber Visits report. One row becomes one upcoming visit. Completed visits are skipped.';
  }
  if (source === 'jobber_recurring') {
    return 'This looks like a Jobber Recurring jobs report. Frequency and the schedule start date become a repeating series. A missing start time uses 9:00 AM in the workspace timezone.';
  }
  if (source === 'housecall_jobs') {
    return 'This looks like a Housecall Pro jobs export. Jobs become one-off visits. Housecall Pro does not publish a recurrence column in that file.';
  }
  return 'Match each column to a field. ZenMaid headers such as Customer Full Name, Service Frequency, Recurrence, and Appointment Date are suggested when present. A frequency on the same row as an appointment creates a series. Unrecognized files are not treated as a confirmed ZenMaid, Launch27, BookingKoala, Swept, or Automaid preset.';
}

export function presetColumnMap(
  headers: string[],
  source: ScheduleImportSource,
): ScheduleImportColumnMap {
  const suggested = suggestScheduleColumnMap(headers);
  if (source === 'housecall_jobs') {
    return {
      ...suggested,
      externalId: findHeaderIndex(headers, 'HCP Id') >= 0 ? 'HCP Id' : suggested.externalId,
      date: findHeaderIndex(headers, 'Date') >= 0 ? 'Date' : suggested.date,
      endTime: findHeaderIndex(headers, 'End Time') >= 0 ? 'End Time' : suggested.endTime,
      title: findHeaderIndex(headers, 'Description') >= 0 ? 'Description' : suggested.title,
      amount: findHeaderIndex(headers, 'Amount') >= 0 ? 'Amount' : suggested.amount,
      assignedTo: findHeaderIndex(headers, 'Employee') >= 0 ? 'Employee' : suggested.assignedTo,
      status: findHeaderIndex(headers, 'Job Status') >= 0 ? 'Job Status' : suggested.status,
      frequency: undefined,
    };
  }
  return suggested;
}

export function fieldMapFor(
  headers: string[],
  source: ScheduleImportSource,
  customMap: ScheduleImportColumnMap | null,
): ScheduleImportFieldMapping[] {
  return scheduleFieldMappings(customMap ?? presetColumnMap(headers, source));
}

export function columnReportFor(
  headers: string[],
  source: ScheduleImportSource,
  customMap: ScheduleImportColumnMap | null,
): { mappedColumns: string[]; ignoredColumns: string[] } {
  return scheduleColumnReport(headers, customMap ?? presetColumnMap(headers, source));
}
