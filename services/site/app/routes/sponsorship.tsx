import { redirect } from 'react-router'

export function loader() {
	throw redirect('/partnership', { status: 301 })
}
