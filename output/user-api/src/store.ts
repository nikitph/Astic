import type { NewUser, UpdateUser, User } from "./types";

export interface UserStore {
  list(): User[];
  getById(id: number): User | undefined;
  create(input: NewUser): User;
  update(id: number, input: UpdateUser): User | undefined;
  delete(id: number): boolean;
}

export function createUserStore(seed: User[] = []): UserStore {
  let nextId = seed.reduce((max, user) => Math.max(max, user.id), 0) + 1;
  const users = new Map<number, User>(seed.map((user) => [user.id, user]));

  return {
    list(): User[] {
      return [...users.values()];
    },
    getById(id: number): User | undefined {
      return users.get(id);
    },
    create(input: NewUser): User {
      const user: User = { id: nextId, ...input };
      nextId += 1;
      users.set(user.id, user);
      return user;
    },
    update(id: number, input: UpdateUser): User | undefined {
      const current = users.get(id);
      if (!current) {
        return undefined;
      }
      const updated: User = { ...current, ...input };
      users.set(id, updated);
      return updated;
    },
    delete(id: number): boolean {
      return users.delete(id);
    },
  };
}
