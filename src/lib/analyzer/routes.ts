export type AuditRoute = {
  id: string;
  path: string;
  label: string;
  group: string;
  expectSelector?: string;
};

export type AuditRouteInput = {
  id?: string;
  path: string;
  label?: string;
  group?: string;
  expectSelector?: string;
};
