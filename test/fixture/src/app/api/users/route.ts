export async function GET() {
  return Response.json([{ id: 1, name: 'Asha' }]);
}

export async function POST(request: Request) {
  return Response.json(await request.json(), { status: 201 });
}
