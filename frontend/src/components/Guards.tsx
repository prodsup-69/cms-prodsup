import type { ReactNode } from 'react';
import { Navigate } from 'react-router';

import { homePath, useUser } from '../lib/auth';

/** Sends the user to their role's home page (or login). */
export function Home() {
  return <Navigate to={homePath(useUser())} replace />;
}

/** Renders children only for a logged-in user with the given role / admin flag. */
export function Require({
  role,
  admin,
  children,
}: {
  role?: 'student' | 'instructor';
  admin?: boolean;
  children: ReactNode;
}) {
  const user = useUser();
  if (!user) return <Navigate to="/login" replace />;
  if ((role && user.role !== role) || (admin && !user.is_admin)) {
    return <Navigate to={homePath(user)} replace />;
  }
  return children;
}
