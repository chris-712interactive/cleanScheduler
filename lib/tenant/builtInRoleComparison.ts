export const BUILT_IN_ROLE_COMPARISON_COLUMNS = [
  'Owner',
  'Admin',
  'Office staff',
  'Field employee',
  'Viewer',
] as const;

export type BuiltInRoleComparisonColumn = (typeof BUILT_IN_ROLE_COMPARISON_COLUMNS)[number];

export interface BuiltInRoleComparisonRow {
  area: string;
  values: Record<BuiltInRoleComparisonColumn, string>;
}

export const BUILT_IN_ROLE_COMPARISON_ROWS: readonly BuiltInRoleComparisonRow[] = [
  {
    area: 'Schedule',
    values: {
      Owner: 'Manage',
      Admin: 'Manage',
      'Office staff': 'Manage',
      'Field employee': 'Assigned visits',
      Viewer: 'View',
    },
  },
  {
    area: 'Customers',
    values: {
      Owner: 'Manage',
      Admin: 'Manage',
      'Office staff': 'Manage',
      'Field employee': 'No',
      Viewer: 'View',
    },
  },
  {
    area: 'Quotes',
    values: {
      Owner: 'Manage',
      Admin: 'Manage',
      'Office staff': 'Manage',
      'Field employee': 'No',
      Viewer: 'View',
    },
  },
  {
    area: 'Invoices',
    values: {
      Owner: 'Manage',
      Admin: 'Manage',
      'Office staff': 'Create, send, record payment',
      'Field employee': 'No',
      Viewer: 'No',
    },
  },
  {
    area: 'Messages',
    values: {
      Owner: 'Reply',
      Admin: 'Reply',
      'Office staff': 'Reply',
      'Field employee': 'No',
      Viewer: 'View',
    },
  },
  {
    area: 'Leads',
    values: {
      Owner: 'Manage',
      Admin: 'Manage',
      'Office staff': 'Manage',
      'Field employee': 'No',
      Viewer: 'View',
    },
  },
  {
    area: 'Plan and payments',
    values: {
      Owner: 'Manage',
      Admin: 'Manage',
      'Office staff': 'No',
      'Field employee': 'No',
      Viewer: 'No',
    },
  },
  {
    area: 'Team',
    values: {
      Owner: 'Manage',
      Admin: 'Manage',
      'Office staff': 'View',
      'Field employee': 'No',
      Viewer: 'View',
    },
  },
  {
    area: 'Settings',
    values: {
      Owner: 'Manage',
      Admin: 'Manage',
      'Office staff': 'No',
      'Field employee': 'Account only',
      Viewer: 'View',
    },
  },
];
