import { APIGatewayProxyHandler } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import { CORS_HEADERS } from './auth-utils';

import { createHmac } from 'crypto';
const ddbClient = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(ddbClient);
const USERS_TABLE = process.env.USERS_TABLE || 'QuantumVault-Users';

export const handler: APIGatewayProxyHandler = async (event) => {
  const email = event.queryStringParameters?.email;

  if (!email) {
    return {
      statusCode: 400,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Email parameter is required' }),
    };
  }

  try {
    const result = await docClient.send(
      new GetCommand({ TableName: USERS_TABLE, Key: { email: email.trim().toLowerCase() } })
    );

    if (!process.env.ENUMERATION_SECRET) throw new Error('Missing salt endpoint secret');
    const dummySalt = createHmac('sha256', process.env.ENUMERATION_SECRET).update(email.trim().toLowerCase()).digest('hex').slice(0, 32);

    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({
        salt: result.Item?.pbkdf2Salt || dummySalt,
        argon2Params: result.Item?.argon2Params || { t: 3, m: 65536, p: 1, dkLen: 32 },
      }),
    };
  } catch (error: any) {
    console.error('Error fetching salt:', error);
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Internal server error' }),
    };
  }
};
