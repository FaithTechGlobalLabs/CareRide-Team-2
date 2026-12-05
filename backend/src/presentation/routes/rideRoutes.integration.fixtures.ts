import { sql } from "kysely";
import { randomUUID } from "node:crypto";

import type { DatabaseClient } from "../../infrastructure/persistence/databaseClient.js";

export async function createRideListFixture(databaseClient: DatabaseClient) {
  const organizationId = randomUUID(),
    staffId = randomUUID(),
    clientId = randomUUID(),
    destinationId = randomUUID();
  const driverId = randomUUID();
  await sql`INSERT INTO organizations (id,name,email,phone) VALUES (${organizationId},'Test org',${organizationId + "@example.test"},'555')`.execute(
    databaseClient
  );
  await sql`INSERT INTO staff (id,organization_id,name,email,phone,password_hash) VALUES (${staffId},${organizationId},'Staff',${staffId + "@example.test"},'555','unused')`.execute(
    databaseClient
  );
  await sql`INSERT INTO clients (id,organization_id,first_name,last_name,dob) VALUES (${clientId},${organizationId},'Jamie','Rider','1980-01-01')`.execute(
    databaseClient
  );
  await sql`INSERT INTO addresses (id,organization_id,name,address,latitude,longitude) VALUES (${destinationId},${organizationId},'Clinic','456 Clinic St',49.28,-123.12)`.execute(
    databaseClient
  );
  await sql`INSERT INTO drivers (id,first_name,last_name,dob,email,phone,password_hash) VALUES (${driverId},'Alex','Driver','1980-01-01',${driverId + "@example.test"},'555-0100','unused')`.execute(
    databaseClient
  );
  await sql`INSERT INTO vehicles (driver_id,make,model,plate_number,seats) VALUES (${driverId},'Test','Car','TEST',4)`.execute(
    databaseClient
  );
  await sql`INSERT INTO driver_verifications (driver_id,approved_by_org_id,document_type,document,status) VALUES (${driverId},${organizationId},'license',decode('00','hex'),'approved')`.execute(
    databaseClient
  );
  await sql`INSERT INTO driver_availabilities (driver_id,centre,radius_m,kind,start_time,end_time,timezone,weekdays) VALUES (${driverId},ST_SetSRID(ST_MakePoint(-123.12,49.28),4326)::geography,10000,'weekly','00:00','23:59','UTC',ARRAY[0,1,2,3,4,5,6]::smallint[])`.execute(
    databaseClient
  );
  return {
    organizationId,
    staffId,
    driverId,
    async createRide(
      input: {
        pickup?: Date;
        status?: "requested" | "approved" | "cancelled";
        driverId?: string;
      } = {}
    ) {
      const id = randomUUID();
      await sql`INSERT INTO ride_requests (id,client_id,requested_by_staff_id,organization_id,pickup_address,pickup_lat,pickup_lng,destination_id,destination_address,destination_lat,destination_lng,requested_pickup_at,passenger_count,status,driver_id)
        VALUES (${id},${clientId},${staffId},${organizationId},'123 Home St',49.28,-123.12,${destinationId},'456 Clinic St',49.28,-123.12,${input.pickup ?? new Date("2035-01-16T10:00:00Z")},2,${input.status ?? "requested"},${input.driverId ?? null})`.execute(
        databaseClient
      );
      return id;
    },
  };
}
