import { createTRPCRouter } from "./trpc";
import { admissionsRouter } from "./routers/admissions";
import { studentsRouter } from "./routers/students";
import { attendanceRouter } from "./routers/attendance";
import { roomsRouter } from "./routers/rooms";
import { identityRouter } from "./routers/identity";
import { seatingRouter } from "./routers/seating";
import { studentExitRouter } from "./routers/studentExit";
import { timetableRouter } from "./routers/timetable";

export const appRouter = createTRPCRouter({
  admissions: admissionsRouter,
  students: studentsRouter,
  attendance: attendanceRouter,
  rooms: roomsRouter,
  identity: identityRouter,
  seating: seatingRouter,
  studentExit: studentExitRouter,
  timetable: timetableRouter,
});

export type AppRouter = typeof appRouter;
