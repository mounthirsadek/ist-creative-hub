import { redirect } from 'next/navigation';

// The sign-in page forwards signed-in users to their own start page.
export default function Home() {
  redirect('/login');
}
