-- CreateTable
CREATE TABLE "Role" (
    "id" UUID NOT NULL,
    "name" VARCHAR(64) NOT NULL,
    "description" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Permission" (
    "id" UUID NOT NULL,
    "name" VARCHAR(64) NOT NULL,
    "description" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Permission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PermissionAction" (
    "permissionId" UUID NOT NULL,
    "action" VARCHAR(64) NOT NULL,

    CONSTRAINT "PermissionAction_pkey" PRIMARY KEY ("permissionId","action")
);

-- CreateTable
CREATE TABLE "Grant" (
    "id" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "permissionId" UUID NOT NULL,
    "allActions" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Grant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GrantAction" (
    "grantId" UUID NOT NULL,
    "permissionId" UUID NOT NULL,
    "action" VARCHAR(64) NOT NULL,

    CONSTRAINT "GrantAction_pkey" PRIMARY KEY ("grantId","action")
);

-- CreateTable
CREATE TABLE "UserRole" (
    "userId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserRole_pkey" PRIMARY KEY ("userId","roleId")
);

-- CreateTable
CREATE TABLE "RbacPolicyState" (
    "id" SMALLINT NOT NULL DEFAULT 1,
    "version" BIGINT NOT NULL DEFAULT 0,
    "bootstrappedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RbacPolicyState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Role_name_key" ON "Role"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Permission_name_key" ON "Permission"("name");

-- CreateIndex
CREATE INDEX "Grant_permissionId_idx" ON "Grant"("permissionId");

-- CreateIndex
CREATE UNIQUE INDEX "Grant_roleId_permissionId_key" ON "Grant"("roleId", "permissionId");

-- CreateIndex
CREATE UNIQUE INDEX "Grant_id_permissionId_key" ON "Grant"("id", "permissionId");

-- CreateIndex
CREATE INDEX "GrantAction_permissionId_action_idx" ON "GrantAction"("permissionId", "action");

-- CreateIndex
CREATE INDEX "UserRole_roleId_idx" ON "UserRole"("roleId");

-- AddForeignKey
ALTER TABLE "PermissionAction" ADD CONSTRAINT "PermissionAction_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "Permission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Grant" ADD CONSTRAINT "Grant_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Grant" ADD CONSTRAINT "Grant_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "Permission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GrantAction" ADD CONSTRAINT "GrantAction_grantId_permissionId_fkey" FOREIGN KEY ("grantId", "permissionId") REFERENCES "Grant"("id", "permissionId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GrantAction" ADD CONSTRAINT "GrantAction_permissionId_action_fkey" FOREIGN KEY ("permissionId", "action") REFERENCES "PermissionAction"("permissionId", "action") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Manual part: not expressible in schema.prisma (Prisma keeps these on diff).
-- ---------------------------------------------------------------------------

-- Names are stored normalized (trimmed, lower-case): docs/RBAC_SPEC.md 1.3.2-1.3.3.
ALTER TABLE "Role" ADD CONSTRAINT "Role_name_format_check"
    CHECK ("name" ~ '^[a-z][a-z0-9._-]{0,63}$');
ALTER TABLE "Permission" ADD CONSTRAINT "Permission_name_format_check"
    CHECK ("name" ~ '^[a-z][a-z0-9._-]{0,63}$');
ALTER TABLE "PermissionAction" ADD CONSTRAINT "PermissionAction_action_format_check"
    CHECK ("action" ~ '^[a-z][a-z0-9._-]{0,63}$');

-- Empty description is stored as NULL.
ALTER TABLE "Role" ADD CONSTRAINT "Role_description_not_empty_check"
    CHECK ("description" <> '');
ALTER TABLE "Permission" ADD CONSTRAINT "Permission_description_not_empty_check"
    CHECK ("description" <> '');

-- Policy state is a single row: admin transactions lock it with UPDATE ... SET version = version + 1.
ALTER TABLE "RbacPolicyState" ADD CONSTRAINT "RbacPolicyState_singleton_check"
    CHECK ("id" = 1);
ALTER TABLE "RbacPolicyState" ADD CONSTRAINT "RbacPolicyState_version_check"
    CHECK ("version" >= 0);

INSERT INTO "RbacPolicyState" ("id", "version", "updatedAt") VALUES (1, 0, CURRENT_TIMESTAMP);
