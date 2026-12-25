/** Galat yang pesannya aman dan berguna untuk ditampilkan ke pengguna/agent. */
export class UserError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
