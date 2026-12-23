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
import { feesRouter } from "./routers/fees";
import { accountingRouter } from "./routers/accounting";
import { transportRouter } from "./routers/transport";
import { libraryRouter } from "./routers/library";
import { examsRouter } from "./routers/exams";
import { platformRouter } from "./routers/platform";
import { principalRouter } from "./routers/principal";
import { driverRouter } from "./routers/driver";
import { studentRouter } from "./routers/student";
import { teacherRouter } from "./routers/teacher";
import { parentRouter } from "./routers/parent";
import { communicationRouter } from "./routers/communication";
import { adminOpsRouter } from "./routers/adminOps";
import { accountRouter } from "./routers/account";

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
  fees: feesRouter,
  accounting: accountingRouter,
  transport: transportRouter,
  library: libraryRouter,
  exams: examsRouter,
  platform: platformRouter,
  principal: principalRouter,
  driver: driverRouter,
  student: studentRouter,
  teacher: teacherRouter,
  parent: parentRouter,
  communication: communicationRouter,
  adminOps: adminOpsRouter,
  account: accountRouter,
});

export type AppRouter = typeof appRouter;
