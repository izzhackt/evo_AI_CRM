"use client";

import { useMemo, useState } from "react";

import { DataTable, DetailSheet, EmptyState } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { GuardedBody, useSheetGuard } from "@/components/staff/admin-next/SheetGuard";
import { sheetEscape } from "@/components/staff/panel/sheet-escape";
import type { StaffRoleWorkspace } from "@/lib/v3/staff-roles-contract";
import type { StaffWorkspaceData } from "@/lib/v3/staff-workspace-contract";

import { StaffAccessLog } from "./StaffAccessLog";
import { StaffMemberSheet } from "./StaffMemberSheet";
import { StaffNewAccess } from "./StaffNewAccess";
import { accessSummary, departmentOf, staffColumns, type StaffLookup } from "./staff-columns";

const PEOPLE_HREF = "/settings?section=staff&view=people";
const memberHref = (id: string | null) => (id ? `${PEOPLE_HREF}&member=${encodeURIComponent(id)}` : PEOPLE_HREF);

/**
 * «Сотрудники»: таблица людей (имя и должность, отдел, доступ словами, состояние) с поиском и фильтрами «Отдел» и «Доступ», панель
 * сотрудника по строке и действия доступа над таблицей. Выбор несёт адрес `?member=` (ссылку можно переслать), но панель открывается
 * сразу из присланных данных, без нового чтения: адрес обновляется на месте. Мягкий переход на другой `?member=` (страница пришла с новым
 * выбором) открывает того сотрудника, а не только первый показ. Панель не закрывается, пока запрос доступа в пути или его итог неизвестен,
 * и спрашивает, если в форме правки есть несохранённое. Чтения, права и команды — прежние.
 */
export function StaffNext({ data, roles, organizationId, selectedMemberId }: Readonly<{
  data: StaffWorkspaceData; roles: StaffRoleWorkspace; organizationId: string; selectedMemberId?: string;
}>) {
  const [openId, setOpenId] = useState<string | null>(selectedMemberId ?? null);
  const [synced, setSynced] = useState(selectedMemberId);
  if (synced !== selectedMemberId) { setSynced(selectedMemberId); setOpenId(selectedMemberId ?? null); }
  const guard = useSheetGuard();
  const [departmentId, setDepartmentId] = useState("");
  // Ушедших (доступ заблокирован) по умолчанию не показываем: удалить запись нельзя, их показывает фильтр «Доступ».
  const [status, setStatus] = useState("active");
  const lookup: StaffLookup = useMemo(() => ({
    departments: new Map(data.departments.map((department) => [department.id, department])),
    access: new Map(roles.members.map((member) => [member.membershipId, member])),
  }), [data.departments, roles.members]);
  const columns = useMemo(() => staffColumns(lookup), [lookup]);
  const visible = data.members.filter((member) =>
    (!departmentId || (departmentId === "unassigned" ? member.metadata.departmentId === null : member.metadata.departmentId === departmentId))
    && (!status || member.status === status));
  const open = data.members.find((member) => member.membershipId === openId) ?? null;
  const choose = (id: string | null) => {
    setOpenId(id);
    // `null`, а не `history.state` — как у отделов: иначе Next не запоминает адрес и после сохранения вернёт прежний, без `member`.
    window.history.replaceState(null, "", memberHref(id));
  };
  return (
    <div className="grid min-w-0 gap-4" data-testid="v3-settings-staff">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StaffNewAccess roles={roles} organizationId={organizationId} />
        <StaffAccessLog requests={data.requests} roles={roles} organizationId={organizationId} />
      </div>
      {selectedMemberId && !data.members.some((member) => member.membershipId === selectedMemberId) && openId === selectedMemberId ? (
        <p role="alert" className="t-body-compact text-danger">Сотрудник не найден или больше недоступен. <Button variant="link" onClick={() => choose(null)}>К сотрудникам</Button></p>
      ) : null}
      <DataTable
        label="Список сотрудников"
        data={visible}
        columns={columns}
        getRowId={(member) => member.membershipId}
        getRowLabel={(member) => member.displayName}
        onRowClick={(member) => choose(member.membershipId)}
        searchPlaceholder="Имя, должность или отдел"
        columnMenu={false}
        pageSize={25}
        toolbar={(
          <>
            <div className="w-44"><NativeSelect aria-label="Отдел" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
              <option value="">Все отделы</option><option value="unassigned">Без отдела</option>
              {data.departments.map((department) => <option key={department.id} value={department.id}>{department.name}{department.status === "archived" ? " · в архиве" : ""}</option>)}
            </NativeSelect></div>
            <div className="w-44"><NativeSelect aria-label="Доступ" value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="">Любой доступ</option><option value="active">Доступ активен</option><option value="suspended">Доступ заблокирован</option>
            </NativeSelect></div>
          </>
        )}
        empty={<EmptyState title={data.members.length ? "Сотрудники не найдены. Измените поиск или фильтры." : "Подключённых сотрудников пока нет."} />}
      />
      <DetailSheet onEscapeKeyDown={sheetEscape} open={open !== null} onOpenChange={(next) => { if (!next && guard.allowClose()) choose(null); }} title={open?.displayName ?? "Сотрудник"}
        description={open ? `${accessSummary(open, lookup)} · ${open.status === "active" ? "Доступ активен" : "Доступ заблокирован"}` : undefined}
        help="Должность не даёт прав доступа.">
        <GuardedBody guard={guard}>
          {open ? <StaffMemberSheet key={open.membershipId} member={open} access={lookup.access.get(open.membershipId)} department={departmentOf(open, lookup)}
            departments={data.departments} roles={roles} organizationId={organizationId} /> : null}
        </GuardedBody>
      </DetailSheet>
    </div>
  );
}
