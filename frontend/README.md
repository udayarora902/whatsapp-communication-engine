# Frontend

Not started. The planned stack is Next.js, React, TypeScript, Tailwind CSS, shadcn/ui, TanStack Query, React Hook Form, Zod and React Flow for the workflow editor.

The backend exposes Swagger at `/docs` and uses:

- `Authorization: Bearer <access token>` for user sessions
- `x-organization-id: <uuid>` to select the active organization
- Socket.IO namespace `/inbox` with `auth: { token, organizationId }` for realtime inbox updates
