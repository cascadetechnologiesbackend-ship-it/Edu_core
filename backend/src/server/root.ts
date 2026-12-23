import { createTRPCRouter } from "./trpc";
import { academicsRouter } from "./routers/academics";
import { admissionsRouter } from "./routers/admissions";
import { studentsRouter } from "./routers/students";
import { attendanceRouter } from "./routers/attendance";
import { roomsRouter } from "./routers/rooms";
import { identityRouter } from "./routers/identity";
import { seatingRouter } from "./routers/seating";
import { studentExitRouter } from "./routers/studentExit";
import { timetableRouter } from "./routers/timetable";
import { settingsRouter } from "./routers/settings";
import { hrRouter } from "./routers/hr";

export const appRouter = createTRPCRouter({
  academics: academicsRouter,
  admissions: admissionsRouter,
  students: studentsRouter,
  attendance: attendanceRouter,
  rooms: roomsRouter,
  identity: identityRouter,
  seating: seatingRouter,
  studentExit: studentExitRouter,
  timetable: timetableRouter,
  settings: settingsRouter,
  hr: hrRouter,
});

export type AppRouter = typeof appRouter;
