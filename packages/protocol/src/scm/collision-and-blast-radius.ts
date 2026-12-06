import type { Task } from '../workspace.js'

export interface FileCollision {
  path: string
  otherTaskId: string
  otherTitle: string
  otherStatus: Task['status']
}

/**
 * Detect files currently modified in `taskId` that are also actively edited in other non-archived
 * threads on the same repository, warning before branches diverge into merge conflicts.
 */
export function detectFileCollisions(
  taskId: string,
  tasks: readonly Pick<
    Task,
    'id' | 'repositoryId' | 'title' | 'status' | 'archivedAt' | 'replica' | 'files'
  >[],
): FileCollision[] {
  const current = tasks.find((task) => task.id === taskId)
  if (!current || !current.files.length) return []
  const myPaths = new Set(current.files.map((file) => file.path))
  const collisions: FileCollision[] = []
  for (const other of tasks) {
    if (
      other.id === current.id ||
      other.repositoryId !== current.repositoryId ||
      other.archivedAt ||
      other.replica ||
      other.status === 'done'
    )
      continue
    for (const file of other.files) {
      if (myPaths.has(file.path)) {
        collisions.push({
          path: file.path,
          otherTaskId: other.id,
          otherTitle: other.title,
          otherStatus: other.status,
        })
      }
    }
  }
  return collisions
}

export type BlastRadiusRisk = 'low' | 'medium' | 'high'

export interface BlastRadiusFinding {
  path: string
  category: 'auth' | 'migration' | 'ci_cd' | 'infra' | 'lockfile' | 'security'
  reason: string
}

export interface BlastRadiusReport {
  risk: BlastRadiusRisk
  fileCount: number
  findings: BlastRadiusFinding[]
}

const SENSITIVE_PATTERNS: ReadonlyArray<{
  category: BlastRadiusFinding['category']
  pattern: RegExp
  reason: string
}> = [
  {
    category: 'auth',
    pattern: /(^|\/)(auth|oauth|session|permission|rbac|jwt)/i,
    reason: 'Authentication or authorization path',
  },
  {
    category: 'migration',
    pattern: /(^|\/)(migrations?|schema\.prisma|\.sql$)/i,
    reason: 'Database migration or schema change',
  },
  {
    category: 'ci_cd',
    pattern: /(^|\/)(\.github\/workflows\/|\.gitlab-ci\.yml|Jenkinsfile)/i,
    reason: 'CI/CD pipeline definition',
  },
  {
    category: 'infra',
    pattern: /(^|\/)(Dockerfile|docker-compose|terraform|k8s|helm)/i,
    reason: 'Container or infrastructure configuration',
  },
  {
    category: 'lockfile',
    pattern: /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|Podfile\.lock)$/i,
    reason: 'Dependency lockfile',
  },
  {
    category: 'security',
    pattern: /(^|\/)(crypto|secret|credential|sandbox|tls|cert)/i,
    reason: 'Security or credential boundary',
  },
]

export function analyzeBlastRadius(paths: readonly string[]): BlastRadiusReport {
  const findings: BlastRadiusFinding[] = []
  for (const path of paths) {
    for (const rule of SENSITIVE_PATTERNS) {
      if (rule.pattern.test(path)) {
        findings.push({ path, category: rule.category, reason: rule.reason })
        break
      }
    }
  }
  const hasHighCategory = findings.some(
    (f) =>
      f.category === 'auth' ||
      f.category === 'migration' ||
      f.category === 'security' ||
      f.category === 'ci_cd',
  )
  const risk: BlastRadiusRisk =
    hasHighCategory || paths.length >= 20
      ? 'high'
      : findings.length > 0 || paths.length >= 8
        ? 'medium'
        : 'low'
  return { risk, fileCount: paths.length, findings }
}
