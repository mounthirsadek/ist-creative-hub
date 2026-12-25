/** Authenticated principal attached to every request after the JWT guard runs. */
export interface AuthUser {
  id: string;
  organizationId: string;
  /** Internal record that business rows are filed under. Every account of an organization shares the same one. */
  companyId: string;
  email: string;
  fullName: string;
  /** Full access. Administrators hold every permission. */
  isAdmin: boolean;
  permissions: Set<string>;
  /** Whether list endpoints may show other people's records (ORGANIZATION) or only the caller's own (SELF). */
  scope: 'ORGANIZATION' | 'SELF';
  /** All record owners of the organization, so rows created before accounts were merged stay visible. */
  companyIds: string[];
}
