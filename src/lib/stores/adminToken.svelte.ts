/** The admin token for /system changes, kept for this tab only (sessionStorage). */
const KEY = 'siesta-ui:admin-token';

class AdminToken {
	value = $state<string>(
		typeof sessionStorage !== 'undefined' ? (sessionStorage.getItem(KEY) ?? '') : ''
	);

	set(token: string): void {
		this.value = token;
		if (token) sessionStorage.setItem(KEY, token);
		else sessionStorage.removeItem(KEY);
	}
}

export const adminToken = new AdminToken();
