import { findHeaderIndex, headerCell } from '@/lib/csv/parseCsv';
import {
  collapseWhitespace,
  firstNormalizedPhone,
  parseEmailList,
  parsePostalCode,
  parseServiceState,
  personNameFromParts,
} from '@/lib/tenant/customerImport/normalize';
import { parseImportedEmployeeIds } from '@/lib/tenant/employeeImport/names';
import {
  SCHEDULE_IMPORT_FIELDS,
  type ScheduleImportColumnMap,
  type ScheduleImportDraft,
  type ScheduleImportFieldKey,
  type ScheduleImportFieldMapping,
  type ScheduleImportSource,
} from '@/lib/tenant/scheduleImport/types';

const HEADER_ALIASES: Record<ScheduleImportFieldKey, string[]> = {
  externalId: ['Job #', 'Job Number', 'HCP Id', 'Visit ID', 'Job ID', 'Appointment ID', 'ID'],
  customerExternalId: ['Client ID', 'Customer ID', 'Customer Id', 'J-ID'],
  firstName: ['First Name', 'First name'],
  lastName: ['Last Name', 'Last name'],
  fullName: [
    'Client name',
    'Customer Full Name',
    'Customer Name',
    'Full Name',
    'Display Name',
    'Name',
  ],
  email: ['Client email', 'Email', 'E-mail', 'Customer Email'],
  phone: ['Client phone', 'Mobile Phone', 'Phone', 'Mobile', 'Customer Phone'],
  street: [
    'Service Street',
    'Service Street 1',
    'Service Address',
    'Street',
    'Address',
    'Address Line 1',
  ],
  city: ['Service City', 'City'],
  state: ['Service State', 'State'],
  postal: ['Service Zip', 'Service ZIP', 'Zip', 'Postal Code', 'Zip Code'],
  title: ['Visit title', 'Title', 'Description', 'Line items', 'Job title'],
  date: ['Date', 'Appointment Date', 'Visit Date', 'Scheduled Date'],
  startTime: ['Start Time', 'Start', 'Appointment Time', 'Time'],
  endTime: ['End Time', 'End'],
  duration: ['Scheduled duration', 'Duration', 'Visit Duration'],
  amount: ['Amount', 'Price', 'Total', 'Job price'],
  assignedTo: ['Assigned to', 'Visits assigned to', 'Employee', 'Cleaner'],
  assignedEmployeeId: [
    'Assigned employee id',
    'Employee ID',
    'Employee Id',
    'Cleaner ID',
    'Staff ID',
  ],
  status: ['Job Status', 'Status', 'Visit Status'],
  completed: ['Visit completed', 'Completed'],
  frequency: ['Visit frequency', 'Service Frequency', 'Recurrence', 'Frequency'],
  scheduleStart: ['Schedule start date', 'Start Date', 'Series Start'],
  scheduleEnd: ['Schedule end date', 'End Date', 'Series End'],
  jobType: ['Job type', 'Service', 'Service Type'],
  notes: ['Notes', 'Visit notes'],
};

export function suggestScheduleColumnMap(headers: string[]): ScheduleImportColumnMap {
  const map: ScheduleImportColumnMap = {};
  for (const field of SCHEDULE_IMPORT_FIELDS) {
    for (const name of HEADER_ALIASES[field.key]) {
      if (findHeaderIndex(headers, name) >= 0) {
        map[field.key] = name;
        break;
      }
    }
  }
  return map;
}

export function parseScheduleColumnMap(raw: string): ScheduleImportColumnMap | null {
  if (!raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const map: ScheduleImportColumnMap = {};
    for (const field of SCHEDULE_IMPORT_FIELDS) {
      const value = parsed[field.key];
      if (typeof value === 'string' && value.trim()) map[field.key] = value.trim();
    }
    return map;
  } catch {
    return null;
  }
}

export function scheduleFieldMappings(map: ScheduleImportColumnMap): ScheduleImportFieldMapping[] {
  return SCHEDULE_IMPORT_FIELDS.filter((field) => map[field.key]).map((field) => ({
    key: field.key,
    label: field.label,
    header: map[field.key]!,
  }));
}

export function scheduleColumnReport(
  headers: string[],
  map: ScheduleImportColumnMap,
): { mappedColumns: string[]; ignoredColumns: string[] } {
  const mapped = new Set(
    Object.values(map)
      .filter((value): value is string => Boolean(value))
      .map((value) => value.trim().toLowerCase()),
  );
  const mappedColumns = headers.filter((header) => mapped.has(header.trim().toLowerCase()));
  const ignoredColumns = headers.filter((header) => !mapped.has(header.trim().toLowerCase()));
  return { mappedColumns, ignoredColumns };
}

function cell(headers: string[], row: string[], header: string | undefined): string {
  if (!header) return '';
  return headerCell(headers, row, header);
}

function splitFullName(fullName: string): { firstName: string | null; lastName: string | null } {
  const parts = personNameFromParts({
    firstName: '',
    lastName: '',
    displayName: fullName,
    companyName: '',
  });
  return {
    firstName: parts.firstName || null,
    lastName: parts.lastName || null,
  };
}

export function mapScheduleRows(
  headers: string[],
  rows: string[][],
  map: ScheduleImportColumnMap,
  source: ScheduleImportSource,
): ScheduleImportDraft[] {
  return rows.map((row, index) => {
    const fullName = collapseWhitespace(cell(headers, row, map.fullName)) || null;
    const split = fullName ? splitFullName(fullName) : { firstName: null, lastName: null };
    const firstName = collapseWhitespace(cell(headers, row, map.firstName)) || split.firstName;
    const lastName = collapseWhitespace(cell(headers, row, map.lastName)) || split.lastName;
    const email = parseEmailList(cell(headers, row, map.email)).primary;
    const phone = firstNormalizedPhone([cell(headers, row, map.phone)]);
    const postal = parsePostalCode(cell(headers, row, map.postal));
    const state = parseServiceState(cell(headers, row, map.state));
    const frequencyRaw = collapseWhitespace(cell(headers, row, map.frequency)) || null;
    const dateRaw =
      collapseWhitespace(cell(headers, row, map.date)) ||
      collapseWhitespace(cell(headers, row, map.scheduleStart)) ||
      null;
    const title =
      collapseWhitespace(cell(headers, row, map.title)) ||
      collapseWhitespace(cell(headers, row, map.jobType)) ||
      'Imported visit';
    const kind = frequencyRaw ? 'series' : 'visit';
    return {
      source,
      sourceRow: index + 2,
      kind,
      externalRef: collapseWhitespace(cell(headers, row, map.externalId)) || null,
      customerExternalRef: collapseWhitespace(cell(headers, row, map.customerExternalId)) || null,
      firstName,
      lastName,
      fullName,
      email,
      phone,
      street: collapseWhitespace(cell(headers, row, map.street)) || null,
      city: collapseWhitespace(cell(headers, row, map.city)) || null,
      state: state.state,
      postalCode: postal.postalCode,
      title,
      dateRaw,
      startTimeRaw: collapseWhitespace(cell(headers, row, map.startTime)) || null,
      endTimeRaw: collapseWhitespace(cell(headers, row, map.endTime)) || null,
      durationRaw: collapseWhitespace(cell(headers, row, map.duration)) || null,
      amountRaw: collapseWhitespace(cell(headers, row, map.amount)) || null,
      assignedTo: collapseWhitespace(cell(headers, row, map.assignedTo)) || null,
      assignedEmployeeIds: parseImportedEmployeeIds(cell(headers, row, map.assignedEmployeeId)),
      cleanerConflict: false,
      statusRaw: collapseWhitespace(cell(headers, row, map.status)) || null,
      completedRaw: collapseWhitespace(cell(headers, row, map.completed)) || null,
      frequencyRaw,
      scheduleStartRaw: collapseWhitespace(cell(headers, row, map.scheduleStart)) || null,
      scheduleEndRaw: collapseWhitespace(cell(headers, row, map.scheduleEnd)) || null,
      jobType: collapseWhitespace(cell(headers, row, map.jobType)) || null,
      notes: collapseWhitespace(cell(headers, row, map.notes)) || null,
      defaultedStartTime: false,
      warnings: [],
    };
  });
}
