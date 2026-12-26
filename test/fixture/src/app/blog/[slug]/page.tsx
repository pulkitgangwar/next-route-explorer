export default function Post() {
  async function like() {
    'use server';
  }
  return <form action={like} />;
}
