import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiRequest, formatError, textResult, isValidProjectId, invalidProjectIdResult } from '../api.js';
import { DASHBOARD_ORIGIN } from '../endpoints.js';

interface Project {
  id: string;
  name: string;
  slug?: string;
  status?: string;
  repo_url?: string;
  branch?: string;
  replicas?: number;
  created_at?: string;
  url?: string;
  needs_database?: boolean;
}

export function registerProjectTools(server: McpServer) {
  server.tool(
    'dailey_list_projects',
    'List all projects with status',
    {},
    async () => {
      const res = await apiRequest<{ projects: Project[] }>('GET', '/projects');
      if (!res.ok) return textResult(formatError(res));

      const projects = res.data.projects;
      if (!projects || projects.length === 0) {
        return textResult(
          `No projects found.\n\nNew to Dailey OS? Open your dashboard at ${DASHBOARD_ORIGIN} — it walks you through connecting your machine (CLI, GitHub, MCP) and creating your first app.`,
        );
      }

      // Include slug — when multiple projects share a name (common with
      // template-generated repos or duplicated test projects) the slug is
      // the disambiguator callers need to pick the right project_id.
      const lines = [
        `Projects (${projects.length})`,
        `${'ID'.padEnd(38)} ${'Name'.padEnd(22)} ${'Slug'.padEnd(24)} ${'Status'.padEnd(10)} Replicas`,
        '─'.repeat(110),
      ];

      for (const p of projects) {
        lines.push(
          `${(p.id || '').padEnd(38)} ${(p.name || '').padEnd(22)} ${(p.slug || '').padEnd(24)} ${(p.status || 'unknown').padEnd(10)} ${p.replicas ?? '-'}`,
        );
      }

      return textResult(lines.join('\n'));
    },
  );

  server.tool(
    'dailey_project_info',
    'Get detailed info about a project including linked services',
    { project_id: z.string().describe('The project ID') },
    async ({ project_id }) => {
      if (!isValidProjectId(project_id)) return invalidProjectIdResult(project_id);
      const res = await apiRequest<any>('GET', `/projects/${project_id}`);
      if (!res.ok) return textResult(formatError(res));

      const p = res.data;
      const lines = [
        `Project: ${p.name}`,
        `─────────────────────────────`,
        `ID:         ${p.id}`,
        `Status:     ${p.status || 'unknown'}`,
        `Repo:       ${p.repo_url || 'none'}`,
        `Branch:     ${p.branch || 'main'}`,
        `Replicas:   ${p.replicas ?? '-'}`,
        `Database:   ${p.database_name ? `${p.database_name} (${p.database_type || 'mysql'})` : 'none'}`,
        `URL:        ${p.url || 'none'}`,
        `Created:    ${p.created_at || 'unknown'}`,
      ];

      const services = p.services;
      if (services?.length > 0) {
        lines.push('');
        lines.push(`Services (${services.length + 1}):`);
        lines.push(`  ● ${p.slug} [primary] ${p.status}`);
        for (const svc of services) {
          lines.push(`  ● ${svc.slug || svc.name} [${svc.service_role || 'secondary'}] ${svc.status}`);
        }
      }

      return textResult(lines.join('\n'));
    },
  );

  server.tool(
    'dailey_project_services',
    'List all services in a multi-container project',
    { project_id: z.string().describe('The project ID') },
    async ({ project_id }) => {
      if (!isValidProjectId(project_id)) return invalidProjectIdResult(project_id);
      const res = await apiRequest<any>('GET', `/projects/${project_id}`);
      if (!res.ok) return textResult(formatError(res));

      const p = res.data;
      const services = p.services || [];

      if (services.length === 0) {
        return textResult(`${p.name} is a single-container project with no linked services.`);
      }

      const lines = [
        `Services for ${p.name} (${services.length + 1} total)`,
        '─'.repeat(60),
        `● ${(p.slug || '').padEnd(30)} primary     ${p.status}`,
      ];

      for (const svc of services) {
        lines.push(`● ${(svc.slug || svc.name || '').padEnd(30)} ${(svc.service_role || 'secondary').padEnd(12)} ${svc.status}`);
      }

      return textResult(lines.join('\n'));
    },
  );

  server.tool(
    'dailey_deploy_multi',
    'Trigger a multi-container deploy for a project with multiple services',
    {
      project_id: z.string().describe('The project ID'),
      selected_services: z.array(z.object({
        name: z.string(),
        type: z.enum(['managed', 'app_service']),
        provider: z.string().optional(),
        dockerfile: z.string().optional(),
        buildContext: z.string().optional(),
      })).optional().describe('Services to deploy (if omitted, deploys all detected services)'),
    },
    async ({ project_id, selected_services }) => {
      if (!isValidProjectId(project_id)) return invalidProjectIdResult(project_id);
      // If no services provided, analyze first to discover them
      let services = selected_services;
      if (!services) {
        const projRes = await apiRequest<any>('GET', `/projects/${project_id}`);
        if (!projRes.ok) return textResult(formatError(projRes));

        const analyzeRes = await apiRequest<any>('POST', '/projects/analyze', {
          repo_url: projRes.data.repo_url,
          branch: projRes.data.branch,
        });
        if (!analyzeRes.ok) return textResult(formatError(analyzeRes));

        const manifest = analyzeRes.data.services_manifest;
        if (!manifest?.entries?.length) {
          return textResult('No multi-service manifest found. For single-container projects use dailey_deploy_bundle (creates + deploys in one call), or dailey_deploy with an existing project_id to redeploy.');
        }
        services = manifest.entries.filter((e: any) => e.type === 'managed' || e.type === 'app_service');
      }

      // Safety: ensure at least one service is marked 'app_service' so the
      // deployer knows which one gets the public ingress. Without this, all
      // services deploy as "internal only" and the project is unreachable
      // with no warning. (Scott hit this on 2026-04-20.)
      const hasAppService = services?.some((s: any) => s.type === 'app_service');
      if (services?.length && !hasAppService) {
        services[0].type = 'app_service';
      }

      const res = await apiRequest<any>('POST', `/projects/${project_id}/deploy-multi`, {
        selected_services: services,
      });
      if (!res.ok) return textResult(formatError(res));

      const primary = services?.find((s: any) => s.type === 'app_service')?.name;
      return textResult([
        `Multi-container deploy triggered!`,
        ``,
        `Build ID:       ${res.data.build_id}`,
        `Deploy Group:   ${res.data.deploy_group_id}`,
        `Services:       ${services?.length || 0}`,
        `Primary (web):  ${primary || 'none — check deploy log'}`,
        ``,
        `Next: call dailey_deploy_status with project_id=${project_id} to watch progress.`,
        `      If it fails, call dailey_build_logs with project_id=${project_id} for full output.`,
      ].join('\n'));
    },
  );

  server.tool(
    'dailey_create_project',
    'Create a project row AND auto-queue the first build. Prefer dailey_deploy_bundle when you also need env vars, service links, or a custom domain — it does create + configure + deploy in a single call. Use this tool only for the bare "just create + build" case.',
    {
      name: z.string().describe('Project name'),
      repo_url: z.string().describe('Git repository URL'),
      branch: z.string().optional().describe('Branch to deploy (default: main)'),
      needs_database: z.boolean().optional().describe('Whether the project needs a database'),
    },
    async ({ name, repo_url, branch, needs_database }) => {
      const body: Record<string, unknown> = { name, repo_url };
      if (branch) body.branch = branch;
      if (needs_database !== undefined) body.needs_database = needs_database;

      const res = await apiRequest<Project & { build_id?: string }>('POST', '/projects', body);
      if (!res.ok) return textResult(formatError(res));

      const p = res.data;
      return textResult(
        [
          `Project created successfully!`,
          ``,
          `ID:       ${p.id}`,
          `Name:     ${p.name}`,
          `Status:   ${p.status || 'pending'}`,
          `Repo:     ${p.repo_url}`,
          ...(p.build_id ? [`Build:    ${p.build_id} (auto-queued — watch with dailey_deploy_status)`] : []),
          `Branch:   ${p.branch || 'main'}`,
          `Database: ${p.needs_database ? 'yes' : 'no'}`,
        ].join('\n'),
      );
    },
  );

  server.tool(
    'dailey_deploy',
    'Trigger a build + deploy for an existing single-container project. Use this to redeploy a project that already exists (e.g., after pushing new commits to the repo). Pass repo_url to change the build source for this deploy (and persist it) — omit it to rebuild the project\'s currently stored source. For multi-service projects use dailey_deploy_multi. To create AND deploy a new project, use dailey_deploy_bundle.',
    {
      project_id: z.string().describe('The project ID to deploy'),
      commit_sha: z.string().optional().describe('Specific commit SHA to deploy (default: HEAD of the configured branch)'),
      repo_url: z.string().optional().describe('Override the build source for this deploy and persist it as the project\'s repo_url: an https/ssh git remote, or this project\'s OWN prebuilt bundle key `zip://deploy-bundles/<project_id>/latest.zip` to redeploy an uploaded bundle. A zip:// value must match this project\'s own bundle key exactly (a cross-tenant key is refused). Omit to rebuild the stored source.'),
    },
    async ({ project_id, commit_sha, repo_url }) => {
      if (!isValidProjectId(project_id)) return invalidProjectIdResult(project_id);
      // Forward repo_url when supplied. The platform (capi POST /api/deploys)
      // PERSISTS it before dispatch — deploy-service builds from the stored
      // repo_url, never the request body, so omitting this field is exactly the
      // gap that made zip-bundle redeploys silently rebuild the old git source.
      const body: Record<string, unknown> = { project_id, commit_sha: commit_sha || 'HEAD' };
      if (repo_url) body.repo_url = repo_url;
      const res = await apiRequest<any>('POST', '/deploys', body);
      if (!res.ok) return textResult(formatError(res));

      const d = res.data || {};
      const lines = [
        `Deploy triggered!`,
        ``,
        `Project:   ${project_id}`,
        `Build ID:  ${d.build_id || '(unknown)'}`,
        `Commit:    ${commit_sha || 'HEAD'}`,
      ];
      // Surface the source deploy-service actually chose (git | zip-redeploy |
      // zip-upload*) so a green tick over the wrong source is visible, not silent.
      if (d.mode) lines.push(`Source:    ${d.mode}`);
      // The exact silent failure this parameter exists to prevent: caller asked
      // for a zip bundle but the platform built from git anyway (unchanged value,
      // or a rejected key). Do not trust the green tick — flag the mismatch.
      if (repo_url?.startsWith('zip://') && d.mode && d.mode !== 'zip-redeploy') {
        lines.push(
          ``,
          `⚠ Requested a zip:// bundle source but the deploy came back mode="${d.mode}", not "zip-redeploy" — the bundle was NOT used. Confirm repo_url is exactly zip://deploy-bundles/${project_id}/latest.zip, then re-check the project's stored repo_url.`,
        );
      }
      lines.push(
        ``,
        `Next: dailey_deploy_status with project_id=${project_id} to watch progress.`,
        `      dailey_build_logs with project_id=${project_id} if it fails.`,
      );
      return textResult(lines.join('\n'));
    },
  );

  server.tool(
    'dailey_delete_project',
    'Delete a project — IRREVERSIBLE. Tears down Deployment, Service, Ingress, Secrets, DB, R2 prefix, DNS. Requires confirm=true to actually delete; calling without confirm returns the project\'s current state + a summary of what would be destroyed so you can verify before committing. (Pitfall #15)',
    {
      project_id: z.string().describe('The project ID to delete'),
      confirm: z.boolean().optional().describe('MUST be true to actually delete. Default false — returns preview only.'),
    },
    async ({ project_id, confirm }) => {
      if (!isValidProjectId(project_id)) return invalidProjectIdResult(project_id);
      if (!confirm) {
        // Preview what would be deleted.
        const info = await apiRequest<any>('GET', `/projects/${project_id}`);
        if (!info.ok) return textResult(formatError(info));
        const p = info.data;
        const lines = [
          `⚠ DELETE PREVIEW — not executed. Re-call with confirm=true to destroy.`,
          '',
          `Project:    ${p.name} (${p.slug})`,
          `ID:         ${p.id}`,
          `Status:     ${p.status}`,
          `Namespace:  ${p.namespace || '-'}`,
          `Database:   ${p.database_name ? `${p.database_name} (${p.database_type})` : 'none'}`,
          `URL:        ${p.url || 'none'}`,
          `Replicas:   ${p.replicas ?? '-'}`,
          '',
          'Will be destroyed:',
          '  • k8s Deployment + Service + Ingress in namespace',
          '  • All Secrets (db creds, env, storage creds if project-local)',
          '  • Postgres/MySQL database + scoped role (if managed DB)',
          '  • R2 storage prefix for this project (if storage-enabled)',
          '  • DNS record at <slug>.dailey.cloud',
          '  • Customer registry image tags (not shared baseline images)',
          '',
          'Will survive:',
          '  • Audit logs, billing usage records (history)',
          '  • Nightly DB backups — retained per retention policy',
          '',
          `To delete: dailey_delete_project(project_id="${project_id}", confirm=true)`,
        ];
        return textResult(lines.join('\n'));
      }
      const res = await apiRequest('DELETE', `/projects/${project_id}`);
      if (!res.ok) return textResult(formatError(res));
      return textResult(`Project ${project_id} deleted successfully.`);
    },
  );
}
