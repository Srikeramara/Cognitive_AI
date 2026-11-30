/** Client-side validation for bulk user import (mirrors the backend UserCreate rules). */
import type { Schemas } from "@/api/client";
import { parseCsv } from "@/lib/csv";

export const MAX_ROWS = 500;

export const TEMPLATE_HEADERS = [
  "full_name",
  "email",
  "role",
  "roll_number",
  "admission_year",
  "semester",
  "section",
  "programme_code",
  "designation",
  "employee_code",
  "password",
] as const;

export const TEMPLATE_CSV =
  `${TEMPLATE_HEADERS.join(",")}\n` +
  "Priya Nair,priya.nair@example.edu,student,25CSE1001,2025,1,A,BTECH-CSE,,,\n" +
  "Karthik Reddy,karthik.reddy@example.edu,student,25CSE1002,2025,1,A,BTECH-CSE,,,\n" +
  "Dr. Lakshmi Menon,lakshmi.menon@example.edu,faculty,,,,,,Assistant Professor,EMP0042,\n";

const ALIASES: Record<string, string> = {
  name: "full_name",
  fullname: "full_name",
  student_name: "full_name",
  email_address: "email",
  roll: "roll_number",
  roll_no: "roll_number",
  rollno: "roll_number",
  current_semester: "semester",
  sem: "semester",
  programme: "programme_code",
  program: "programme_code",
  program_code: "programme_code",
  year: "admission_year",
  employee_id: "employee_code",
};

export interface ImportRow {
  line: number; // 1-based data row number in the file (excluding header)
  values: Record<string, string>;
  errors: string[];
  payload?: Schemas["UserCreate"];
}

export interface ImportParse {
  headers: string[];
  missingColumns: string[];
  rows: ImportRow[];
  fileError?: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateImport(
  text: string,
  { defaultPassword, programmes }: { defaultPassword: string; programmes: { id: string; code: string }[] },
): ImportParse {
  const parsed = parseCsv(text);
  const headers = parsed.headers.map((h) => ALIASES[h] ?? h);
  const missingColumns = ["full_name", "email"].filter((c) => !headers.includes(c));
  if (!parsed.headers.length) return { headers, missingColumns: [], rows: [], fileError: undefined };
  if (missingColumns.length) return { headers, missingColumns, rows: [] };

  const rows: ImportRow[] = parsed.rows.map((raw, i) => {
    const values: Record<string, string> = {};
    parsed.headers.forEach((h, idx) => (values[headers[idx]] = raw[h] ?? ""));
    return { line: i + 1, values, errors: [] };
  });

  const emailCount = new Map<string, number>();
  const rollCount = new Map<string, number>();
  for (const r of rows) {
    const e = r.values.email?.toLowerCase();
    if (e) emailCount.set(e, (emailCount.get(e) ?? 0) + 1);
    const roll = r.values.roll_number?.toUpperCase();
    if (roll) rollCount.set(roll, (rollCount.get(roll) ?? 0) + 1);
  }

  const programmeByCode = new Map(programmes.map((p) => [p.code.toUpperCase(), p.id]));
  const defaultOk = defaultPassword.length >= 10;

  for (const r of rows) {
    const v = r.values;
    const err = r.errors;
    const role = (v.role || "student").toLowerCase();
    const name = v.full_name ?? "";
    const email = v.email ?? "";
    if (name.length < 2) err.push("Full name is required");
    if (!email) err.push("Email is required");
    else if (!EMAIL.test(email)) err.push("Email is not valid");
    else if ((emailCount.get(email.toLowerCase()) ?? 0) > 1) err.push("Email appears more than once in this file");
    if (!["student", "faculty", "admin"].includes(role)) err.push(`Role must be student, faculty or admin (got “${v.role}”)`);

    const password = v.password || defaultPassword;
    if (v.password && v.password.length < 10) err.push("Password must be at least 10 characters");
    else if (!v.password && !defaultOk) err.push("No password: set a default password above");

    let studentProfile: Schemas["StudentProfileIn"] | null = null;
    let facultyProfile: Schemas["FacultyProfileIn"] | null = null;
    if (role === "student") {
      const roll = (v.roll_number ?? "").toUpperCase();
      if (!roll) err.push("Roll number is required for students");
      else if (roll.length < 3 || roll.length > 32) err.push("Roll number must be 3–32 characters");
      else if ((rollCount.get(roll) ?? 0) > 1) err.push(`Duplicate roll number ${roll} in this file`);
      const year = Number(v.admission_year);
      if (!v.admission_year) err.push("Admission year is required for students");
      else if (!Number.isInteger(year) || year < 2000 || year > 2100) err.push("Admission year must be between 2000 and 2100");
      const sem = v.semester ? Number(v.semester) : 1;
      if (!Number.isInteger(sem) || sem < 1 || sem > 12) err.push("Semester must be 1–12");
      if ((v.section ?? "").length > 8) err.push("Section must be up to 8 characters");
      let programmeId: string | null = null;
      if (v.programme_code) {
        programmeId = programmeByCode.get(v.programme_code.toUpperCase()) ?? null;
        if (!programmeId) err.push(`Unknown programme code ${v.programme_code}`);
      }
      studentProfile = {
        roll_number: roll,
        admission_year: year,
        current_semester: sem,
        section: v.section || null,
        programme_id: programmeId,
      };
    } else if (role === "faculty") {
      if ((v.designation ?? "").length < 2) err.push("Designation is required for faculty");
      if ((v.employee_code ?? "").length > 32) err.push("Employee code must be up to 32 characters");
      facultyProfile = { designation: v.designation ?? "", employee_code: v.employee_code || null };
    }

    if (!err.length) {
      r.payload = {
        full_name: name,
        email,
        role: role as Schemas["UserRole"],
        password,
        student_profile: studentProfile,
        faculty_profile: facultyProfile,
      };
    }
  }

  return {
    headers,
    missingColumns: [],
    rows,
    fileError:
      rows.length > MAX_ROWS
        ? `This file has ${rows.length} rows. Import at most ${MAX_ROWS} at a time — split the file.`
        : undefined,
  };
}
