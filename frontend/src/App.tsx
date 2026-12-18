import { lazy, Suspense } from 'react'
import { LoadingIndicator } from '@/components/ui/LoadingIndicator'
import { Navigate, Route, Routes } from 'react-router-dom'
import { ProtectedRoute } from '@/components/auth/ProtectedRoute'
import { UploadProvider } from '@/context/UploadContext'


const DriveLayout = lazy(() => import('@/layouts/DriveLayout').then(module => ({ default: module.DriveLayout })))
const AllFilesPage = lazy(() => import('@/pages/AllFilesPage').then(module => ({ default: module.AllFilesPage })))
const ArchivedPage = lazy(() => import('@/pages/ArchivedPage').then(module => ({ default: module.ArchivedPage })))
const LoginPage = lazy(() => import('@/pages/LoginPage').then(module => ({ default: module.LoginPage })))
const GoogleAuthPage = lazy(() => import('@/pages/GoogleAuthPage').then(module => ({ default: module.GoogleAuthPage })))
const GoogleConnectedPage = lazy(() => import('@/pages/GoogleConnectedPage').then(module => ({ default: module.GoogleConnectedPage })))
const QuotaTrackerPage = lazy(() => import('@/pages/QuotaTrackerPage').then(module => ({ default: module.QuotaTrackerPage })))
const RecentPage = lazy(() => import('@/pages/RecentPage').then(module => ({ default: module.RecentPage })))
const RegisterPage = lazy(() => import('@/pages/RegisterPage').then(module => ({ default: module.RegisterPage })))
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then(module => ({ default: module.SettingsPage })))
const SharedPage = lazy(() => import('@/pages/SharedPage').then(module => ({ default: module.SharedPage })))
const StarredPage = lazy(() => import('@/pages/StarredPage').then(module => ({ default: module.StarredPage })))
const PublicFilePage = lazy(() => import('@/pages/PublicFilePage').then(module => ({ default: module.PublicFilePage })))
const ApiManagementPage = lazy(() => import('@/pages/ApiManagementPage').then(module => ({ default: module.ApiManagementPage })))
const TrashPage = lazy(() => import('@/pages/TrashPage').then(module => ({ default: module.TrashPage })))
const ActivityLogPage = lazy(() => import('@/pages/ActivityLogPage').then(module => ({ default: module.ActivityLogPage })))

function App() {
  return (
    <UploadProvider>
      <Suspense fallback={<LoadingIndicator label="Loading NanoDrive" fullPage />}>
      <Routes>
      <Route path="login" element={<LoginPage />} />
      <Route path="register" element={<RegisterPage />} />
      <Route path="google-auth" element={<GoogleAuthPage />} />
      <Route path="google-connected" element={<GoogleConnectedPage />} />
      <Route path="public/files/:token" element={<PublicFilePage />} />
      <Route path="public/files/:token/embed" element={<PublicFilePage embed />} />
      <Route element={<ProtectedRoute />}>
        <Route element={<DriveLayout />}>
          <Route index element={<Navigate to="/all-files" replace />} />
          <Route path="all-files" element={<AllFilesPage />} />
          <Route path="quota" element={<QuotaTrackerPage />} />
          <Route path="shared" element={<SharedPage />} />
          <Route path="recent" element={<RecentPage />} />
          <Route path="starred" element={<StarredPage />} />
          <Route path="archived" element={<ArchivedPage />} />
          <Route path="trash" element={<TrashPage />} />
          <Route path="activity" element={<ActivityLogPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="api" element={<ApiManagementPage />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/all-files" replace />} />
      </Routes>
      </Suspense>
    </UploadProvider>
  )
}


export default App
