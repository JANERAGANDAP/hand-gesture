import type { ReactElement } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth, type Role } from "../contexts/AuthContext";

interface ProtectedRouteProps {
  roles: Role[];
  children: ReactElement;
}

const ProtectedRoute = ({ roles, children }: ProtectedRouteProps) => {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return null;

  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  if (!roles.includes(user.role)) return <Navigate to="/" replace />;

  return children;
};

export default ProtectedRoute;
