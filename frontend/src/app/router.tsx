import { lazy } from "react";
import { createBrowserRouter, Navigate } from "react-router-dom";

import { HOME_FOR_ROLE, RequireRole, useAuth } from "@/auth/AuthProvider";
import { AppShell } from "@/components/layout/AppShell";
import LoginPage from "@/features/auth/LoginPage";
import NotFoundPage from "@/features/auth/NotFoundPage";

// Route-level code splitting: each role only downloads its own screens.
const p = {
  account: lazy(() => import("@/features/auth/AccountPage")),
  // Admin
  adminOverview: lazy(() => import("@/features/admin/OverviewPage")),
  adminUsers: lazy(() => import("@/features/admin/UsersPage")),
  adminImport: lazy(() => import("@/features/admin/ImportUsersPage")),
  adminAcademics: lazy(() => import("@/features/admin/AcademicsPage")),
  adminCourses: lazy(() => import("@/features/admin/CoursesPage")),
  adminClasses: lazy(() => import("@/features/admin/ClassesPage")),
  adminClass: lazy(() => import("@/features/admin/ClassDetailPage")),
  adminProvisions: lazy(() => import("@/features/admin/ProvisionsPage")),
  adminSettings: lazy(() => import("@/features/admin/SettingsPage")),
  adminAudit: lazy(() => import("@/features/admin/AuditPage")),
  adminQuality: lazy(() => import("@/features/admin/AssessmentQualityPage")),
  // Faculty
  facultyHome: lazy(() => import("@/features/faculty/HomePage")),
  facultyCourses: lazy(() => import("@/features/faculty/CoursesPage")),
  facultyCourse: lazy(() => import("@/features/faculty/CourseDetailPage")),
  facultyQuestions: lazy(() => import("@/features/faculty/QuestionBankPage")),
  facultyQuestion: lazy(() => import("@/features/faculty/QuestionEditorPage")),
  facultyAssessments: lazy(() => import("@/features/faculty/AssessmentsPage")),
  facultyAssessment: lazy(() => import("@/features/faculty/AssessmentBuilderPage")),
  facultyInsights: lazy(() => import("@/features/faculty/ClassInsightsPage")),
  facultyMarking: lazy(() => import("@/features/faculty/MarkingPage")),
  facultyMarksSheet: lazy(() => import("@/features/faculty/MarksSheetPage")),
  facultyItems: lazy(() => import("@/features/faculty/ItemAnalysisPage")),
  facultyAttempt: lazy(() => import("@/features/faculty/StudentInsightPage")),
  facultyStudents: lazy(() => import("@/features/faculty/StudentsPage")),
  facultyStudent: lazy(() => import("@/features/faculty/StudentProfilePage")),
  facultyRevaluation: lazy(() => import("@/features/faculty/records/RevaluationPage")),
  facultyModeration: lazy(() => import("@/features/faculty/records/ModerationPage")),
  facultyIntegrity: lazy(() => import("@/features/faculty/records/IntegrityPage")),
  printPaper: lazy(() => import("@/features/faculty/records/PrintPaperPage")),
  adminIntegrity: lazy(() => import("@/features/admin/IntegritySummaryPage")),
  adminAttainment: lazy(() => import("@/features/admin/AttainmentSummaryPage")),
  facultyAttainmentList: lazy(() => import("@/features/faculty/attainment/AttainmentListPage")),
  attainment: lazy(() => import("@/features/faculty/attainment/AttainmentPage")),
  courseFile: lazy(() => import("@/features/faculty/attainment/CourseFilePage")),
  // Student
  studentHome: lazy(() => import("@/features/student/HomePage")),
  studentAssessments: lazy(() => import("@/features/student/AssessmentsPage")),
  studentStart: lazy(() => import("@/features/student/StartAssessmentPage")),
  studentExam: lazy(() => import("@/features/student/ExamPage")),
  studentSubmitted: lazy(() => import("@/features/student/SubmittedPage")),
  studentResults: lazy(() => import("@/features/student/ResultsPage")),
  studentFeedback: lazy(() => import("@/features/student/FeedbackPage")),
  studentProgress: lazy(() => import("@/features/student/ProgressPage")),
  studentPrivacy: lazy(() => import("@/features/student/PrivacyPage")),
  studentSurvey: lazy(() => import("@/features/student/ExitSurveyPage")),
};

function HomeRedirect() {
  const { user } = useAuth();
  return <Navigate to={user ? HOME_FOR_ROLE[user.role] : "/login"} replace />;
}

const shell = (roles: ("admin" | "faculty" | "student")[]) => (
  <RequireRole roles={roles}>
    <AppShell />
  </RequireRole>
);

export const router = createBrowserRouter([
  { path: "/", element: <HomeRedirect /> },
  { path: "/login", element: <LoginPage /> },
  {
    element: shell(["admin", "faculty", "student"]),
    children: [{ path: "/account", element: <p.account /> }],
  },
  {
    path: "/admin",
    element: shell(["admin"]),
    children: [
      { index: true, element: <p.adminOverview /> },
      { path: "users", element: <p.adminUsers /> },
      { path: "users/import", element: <p.adminImport /> },
      { path: "academics", element: <p.adminAcademics /> },
      { path: "courses", element: <p.adminCourses /> },
      { path: "classes", element: <p.adminClasses /> },
      { path: "classes/:offeringId", element: <p.adminClass /> },
      { path: "provisions", element: <p.adminProvisions /> },
      { path: "settings", element: <p.adminSettings /> },
      { path: "audit", element: <p.adminAudit /> },
      { path: "quality", element: <p.adminQuality /> },
      { path: "integrity", element: <p.adminIntegrity /> },
      { path: "integrity/:assessmentId", element: <p.facultyIntegrity audience="admin" /> },
      { path: "attainment", element: <p.adminAttainment /> },
      { path: "attainment/:offeringId", element: <p.attainment audience="admin" /> },
    ],
  },
  {
    path: "/faculty",
    element: shell(["faculty"]),
    children: [
      { index: true, element: <p.facultyHome /> },
      { path: "courses", element: <p.facultyCourses /> },
      { path: "courses/:courseId", element: <p.facultyCourse /> },
      { path: "questions", element: <p.facultyQuestions /> },
      { path: "questions/new", element: <p.facultyQuestion /> },
      { path: "questions/:questionId", element: <p.facultyQuestion /> },
      { path: "assessments", element: <p.facultyAssessments /> },
      { path: "assessments/new", element: <p.facultyAssessment /> },
      { path: "assessments/:assessmentId", element: <p.facultyAssessment /> },
      { path: "assessments/:assessmentId/insights", element: <p.facultyInsights /> },
      { path: "assessments/:assessmentId/marking", element: <p.facultyMarking /> },
      { path: "assessments/:assessmentId/marks", element: <p.facultyMarksSheet /> },
      { path: "assessments/:assessmentId/items", element: <p.facultyItems /> },
      { path: "assessments/:assessmentId/revaluation", element: <p.facultyRevaluation /> },
      { path: "assessments/:assessmentId/moderation", element: <p.facultyModeration /> },
      { path: "assessments/:assessmentId/integrity", element: <p.facultyIntegrity /> },
      { path: "attempts/:attemptId", element: <p.facultyAttempt /> },
      { path: "students", element: <p.facultyStudents /> },
      { path: "classes/:offeringId/students/:studentId", element: <p.facultyStudent /> },
      { path: "attainment", element: <p.facultyAttainmentList /> },
      { path: "attainment/:offeringId", element: <p.attainment /> },
    ],
  },
  {
    // Printed on A4, outside the app shell.
    path: "/print/assessments/:assessmentId",
    element: (
      <RequireRole roles={["faculty", "admin"]}>
        <p.printPaper />
      </RequireRole>
    ),
  },
  {
    path: "/print/classes/:offeringId/course-file",
    element: (
      <RequireRole roles={["faculty", "admin"]}>
        <p.courseFile />
      </RequireRole>
    ),
  },
  {
    // The exam runs full-screen, outside the app shell, to minimise distraction.
    path: "/student/attempts/:attemptId",
    element: (
      <RequireRole roles={["student"]}>
        <p.studentExam />
      </RequireRole>
    ),
  },
  {
    path: "/student",
    element: shell(["student"]),
    children: [
      { index: true, element: <p.studentHome /> },
      { path: "assessments", element: <p.studentAssessments /> },
      { path: "assessments/:assessmentId/start", element: <p.studentStart /> },
      { path: "attempts/:attemptId/submitted", element: <p.studentSubmitted /> },
      { path: "results", element: <p.studentResults /> },
      { path: "results/:attemptId", element: <p.studentFeedback /> },
      { path: "progress", element: <p.studentProgress /> },
      { path: "privacy", element: <p.studentPrivacy /> },
      { path: "surveys/:offeringId", element: <p.studentSurvey /> },
    ],
  },
  { path: "*", element: <NotFoundPage /> },
]);
