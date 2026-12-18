import { PageHeader } from '@/components/drive/PageHeader'
import { QuickFiles } from '@/components/drive/QuickFiles'

export function StarredPage() {
  return (
    <>
      <PageHeader title="Starred" description="Files you’ve marked for quick access." />
      <QuickFiles source="starred" />
    </>
  )
}
