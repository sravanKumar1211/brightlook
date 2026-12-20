import { Router } from 'express';
import { In } from 'typeorm';
import { getManager } from '../../config/database.js';
import {
  ProjectEntity,
  ApprovalRequestEntity,
  VendorBillEntity,
  UserEntity,
  CustomerPaymentEntity,
  DecisionRequestEntity,
  ProjectAssignmentEntity,
} from '../../entities/index.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { asyncHandler, send } from '../../utils/helpers.js';
import * as projectsRepo from '../projects/projects.repository.js';
import { shape } from '../projects/projects.service.js';

const router = Router();
router.use(authenticate);

router.get('/admin/dashboard', authorize('ADMIN'), asyncHandler(async (req, res) => {
  const [row] = await getManager().query(`
    SELECT
      (SELECT COUNT(*)::int FROM projects WHERE deleted_at IS NULL AND status IN ('IN_PROGRESS','NOT_STARTED','PLANNED','ON_HOLD')) AS "activeProjects",
      (SELECT COUNT(*)::int FROM projects WHERE deleted_at IS NULL AND status = 'COMPLETED') AS "completedProjects",
      (SELECT COUNT(*)::int FROM approval_requests WHERE status = 'PENDING') AS "pendingApprovals",
      (SELECT COUNT(*)::int FROM vendor_bills WHERE status IN ('PENDING_ADMIN_REVIEW','RESUBMITTED')) AS "billsAwaitingReview",
      (SELECT COUNT(*)::int FROM users WHERE role = 'CUSTOMER' AND status = 'ACTIVE') AS "totalCustomers",
      (SELECT COUNT(*)::int FROM users WHERE role = 'PROJECT_MANAGER' AND status = 'ACTIVE') AS "totalProjectManagers",
      (SELECT COALESCE(SUM(contract_amount), 0) FROM projects WHERE deleted_at IS NULL AND status NOT IN ('CANCELLED','ARCHIVED')) AS "totalContractValue",
      (SELECT COALESCE(SUM(cp.amount), 0) FROM customer_payments cp INNER JOIN projects p ON p.id = cp.project_id WHERE p.deleted_at IS NULL) AS "paymentsReceived"
  `);

  const totalContractValue = Number(row?.totalContractValue ?? 0);
  const paymentsReceived = Number(row?.paymentsReceived ?? 0);
  const outstandingReceivables = Math.max(0, Math.round((totalContractValue - paymentsReceived) * 100) / 100);

  send(res, 'Dashboard retrieved', {
    activeProjects: Number(row?.activeProjects ?? 0),
    completedProjects: Number(row?.completedProjects ?? 0),
    pendingApprovals: Number(row?.pendingApprovals ?? 0),
    billsAwaitingReview: Number(row?.billsAwaitingReview ?? 0),
    totalCustomers: Number(row?.totalCustomers ?? 0),
    totalProjectManagers: Number(row?.totalProjectManagers ?? 0),
    totalContractValue,
    paymentsReceived,
    outstandingReceivables,
  });
}));

router.get('/pm/dashboard', authorize('PROJECT_MANAGER'), asyncHandler(async (req, res) => {
  const exec = getManager();
  const [{ rows }, bills, recentBillsRaw] = await Promise.all([
    projectsRepo.list(exec, { user: req.user, page: 1, limit: 100 }),
    exec.getRepository(VendorBillEntity)
      .createQueryBuilder('b')
      .select('b.status', 'status')
      .addSelect('COUNT(*)::int', 'n')
      .where(
        (sub) => {
          const sq = sub.subQuery()
            .select('1')
            .from(ProjectAssignmentEntity, 'x')
            .where("x.project_id = b.project_id AND x.user_id = :authUserId AND x.assignment_role = 'PROJECT_MANAGER' AND x.is_active = true")
            .getQuery();
          return `EXISTS ${sq}`;
        },
        { authUserId: req.user.id },
      )
      .groupBy('b.status')
      .getRawMany(),
    exec.getRepository(VendorBillEntity)
      .createQueryBuilder('b')
      .withDeleted()
      .innerJoin('b.project', 'p')
      .select([
        'b.id AS id',
        'b.invoice_number AS "invoiceNumber"',
        'b.vendor_name AS "vendorName"',
        'b.amount AS amount',
        'b.status AS status',
        'b.created_at AS "createdAt"',
        'p.name AS "projectName"',
      ])
      .where(
        (sub) => {
          const sq = sub.subQuery()
            .select('1')
            .from(ProjectAssignmentEntity, 'x')
            .where("x.project_id = b.project_id AND x.user_id = :authUserId AND x.assignment_role = 'PROJECT_MANAGER' AND x.is_active = true")
            .getQuery();
          return `EXISTS ${sq}`;
        },
        { authUserId: req.user.id },
      )
      .orderBy('b.created_at', 'DESC')
      .limit(6)
      .getRawMany(),
  ]);

  const recentBills = recentBillsRaw.map((b) => ({ ...b, amount: Number(b.amount) }));
  send(res, 'Dashboard retrieved', {
    projects: rows.map(shape),
    billCounts: Object.fromEntries(bills.map((b) => [b.status, b.n])),
    recentBills,
  });
}));

router.get('/customer/dashboard', authorize('CUSTOMER'), asyncHandler(async (req, res) => {
  const exec = getManager();
  const [{ rows }, pending] = await Promise.all([
    projectsRepo.list(exec, { user: req.user, page: 1, limit: 50 }),
    exec.getRepository(DecisionRequestEntity)
      .createQueryBuilder('d')
      .select([
        'd.id AS id',
        'd.title AS title',
        'd.project_id AS "projectId"',
        'd.deadline AS deadline',
      ])
      .where("d.status = 'PENDING_CUSTOMER'")
      .andWhere(
        (sub) => {
          const sq = sub.subQuery()
            .select('1')
            .from(ProjectAssignmentEntity, 'x')
            .where("x.project_id = d.project_id AND x.user_id = :authUserId AND x.assignment_role = 'CUSTOMER' AND x.is_active = true")
            .getQuery();
          return `EXISTS ${sq}`;
        },
        { authUserId: req.user.id },
      )
      .getRawMany(),
  ]);

  send(res, 'Dashboard retrieved', { projects: rows.map(shape), pendingDecisions: pending });
}));

export default router;
