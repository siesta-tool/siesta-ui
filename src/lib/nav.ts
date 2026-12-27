import {
	analyticsOutline,
	cloudUploadOutline,
	gitNetworkOutline,
	gridOutline,
	layersOutline,
	pulseOutline,
	searchOutline,
	settingsOutline
} from 'ionicons/icons';

export interface NavItem {
	href: string;
	label: string;
	icon: string;
	description: string;
}

export const NAV: { group: string; items: NavItem[] }[] = [
	{
		group: 'Monitor',
		items: [
			{
				href: '/',
				label: 'Dashboard',
				icon: gridOutline,
				description: 'Health, tasks and logs at a glance'
			},
			{
				href: '/tasks',
				label: 'Tasks',
				icon: pulseOutline,
				description: 'Every request Siesta runs as a task'
			}
		]
	},
	{
		group: 'Operate',
		items: [
			{
				href: '/indexing',
				label: 'Indexing',
				icon: cloudUploadOutline,
				description: 'Upload and index logs'
			},
			{
				href: '/querying',
				label: 'Querying',
				icon: searchOutline,
				description: 'Detect, count and explore patterns'
			},
			{
				href: '/mining',
				label: 'Mining',
				icon: gitNetworkOutline,
				description: 'Mine Declare constraints'
			},
			{
				href: '/analysis',
				label: 'Analysis',
				icon: analyticsOutline,
				description: 'Analyses, group comparison, process models'
			}
		]
	},
	{
		group: 'Manage',
		items: [
			{
				href: '/logs',
				label: 'Logs',
				icon: layersOutline,
				description: 'Namespaces, logs, tables and SQL'
			},
			{
				href: '/system',
				label: 'System',
				icon: settingsOutline,
				description: 'Status and configuration'
			}
		]
	}
];

/** The nav item a path belongs to. */
export function navItemFor(pathname: string): NavItem | undefined {
	const items = NAV.flatMap((g) => g.items);
	return items.find((i) =>
		i.href === '/' ? pathname === '/' : pathname === i.href || pathname.startsWith(`${i.href}/`)
	);
}
