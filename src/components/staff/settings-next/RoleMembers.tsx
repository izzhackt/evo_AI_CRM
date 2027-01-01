import { shortPersonName } from "@/components/staff/queue/person-name";
import type { StaffRoleWorkspace } from "@/lib/v3/staff-roles-contract";

/**
 * Кому назначена роль: имена из того же чтения, что и число «Сотрудников» (назначения действующих ролей). Администратор тоже
 * в списке, даже если в таблице «Сотрудники» у него написано только «Администратор». Полное имя — в подсказке.
 */
export function RoleMembers({ roleId, members }: Readonly<{ roleId: string; members: StaffRoleWorkspace["members"] }>) {
  const holders = members.filter((member) => member.assignments.some((assignment) => assignment.roleId === roleId));
  if (holders.length === 0) return null;
  return (
    <section className="grid gap-2" aria-label="Кому назначена">
      <h3 className="t-item text-fg">Кому назначена</h3>
      <ul className="divide-y divide-border t-body-compact">
        {holders.map((member) => <li key={member.membershipId} className="py-2 [overflow-wrap:anywhere]" title={member.displayName}>{shortPersonName(member.displayName)}</li>)}
      </ul>
    </section>
  );
}
