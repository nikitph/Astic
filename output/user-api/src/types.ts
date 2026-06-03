export type UserRole = "admin" | "member";

export interface User {
  id: number;
  email: string;
  role: UserRole;
}

export interface NewUser {
  email: string;
  role: UserRole;
}

export interface UpdateUser {
  email?: string;
  role?: UserRole;
}

export interface AuthPayload {
  userId: number;
  email: string;
  role: UserRole;
}

export interface ApiResponse<T> {
  data?: T;
  error?: string;
}
