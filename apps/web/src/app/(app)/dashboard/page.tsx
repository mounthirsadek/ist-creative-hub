'use client';

import { useAuth } from '@/lib/auth';
import { AdminDashboardView } from './admin-dashboard';
import { EmployeeDashboardView } from './employee-dashboard';

export default function DashboardPage() {
  const { can } = useAuth();
  return can('dashboard.admin') ? <AdminDashboardView /> : <EmployeeDashboardView />;
}
