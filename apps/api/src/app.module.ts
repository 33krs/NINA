import { Module, ValidationPipe, type DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { FamiliesModule } from './families/families.module';
import { PatientsModule } from './patients/patients.module';
import { PrismaModule } from './prisma/prisma.module';
import { PrismaService } from './prisma/prisma.service';
import { AppointmentsModule } from './modules/appointments/appointments.module';
import { EncountersModule } from './modules/encounters/encounters.module';
import { OdontogramModule } from './modules/odontogram/odontogram.module';
import { ImmunizationModule } from './modules/immunization/immunization.module';
import { SimulatedImmunizationModule } from './modules/immunization/simulated-immunization.module';
import { VitalSignsModule } from './modules/vital-signs/vital-signs.module';
import { HealthControlsModule } from './modules/health-controls/health-controls.module';
import { PrescriptionsModule } from './modules/prescriptions/prescriptions.module';
import { ArticlesModule } from './modules/articles/articles.module';
import { MovementsModule } from './modules/movements/movements.module';
import { OrdersModule } from './modules/orders/orders.module';
import { ReceptionsModule } from './modules/receptions/receptions.module';
import { StockModule } from './modules/stock/stock.module';
import { ReportsModule } from './modules/reports/reports.module';
import { ProfessionalsModule } from './modules/professionals/professionals.module';
import { WarehousesModule } from './modules/warehouses/warehouses.module';
import { HealthProblemsModule } from './modules/health-problems/health-problems.module';
import { SupervisionCalendarModule } from './modules/supervision-calendar/supervision-calendar.module';
import { InstitutionalCalendarModule } from './modules/institutional-calendar/institutional-calendar.module';
import { AccountsModule } from './modules/accounts/accounts.module';
import { validationException } from './common/validation-exception';
import { RejectUnstorableTextPipe } from './common/reject-unstorable-text.pipe';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { ResponseEnvelopeInterceptor } from './common/response-envelope.interceptor';
import { AccessBoundaryGuard } from './modules/auth/access-boundary.guard';
import { CurrentAccountController } from './modules/auth/current-account.controller';
import {
  ACCESS_BOUNDARY,
  type AccessBoundaryDependencies,
} from './modules/auth/access-boundary';

@Module({
  imports: [
    PrismaModule,
    PatientsModule,
    FamiliesModule,
    AppointmentsModule,
    EncountersModule,
    OdontogramModule,
    SimulatedImmunizationModule,
    ImmunizationModule,
    VitalSignsModule,
    HealthControlsModule,
    PrescriptionsModule,
    ProfessionalsModule,
    WarehousesModule,
    ArticlesModule,
    ReceptionsModule,
    MovementsModule,
    OrdersModule,
    StockModule,
    ReportsModule,
    HealthProblemsModule,
    SupervisionCalendarModule,
    InstitutionalCalendarModule,
    AccountsModule,
  ],
  controllers: [AppController, CurrentAccountController],
  providers: [
    AppService,
    AccessBoundaryGuard,
    { provide: APP_GUARD, useExisting: AccessBoundaryGuard },
    { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    // Before the validation pipe, so it sees the input as it arrived.
    { provide: APP_PIPE, useClass: RejectUnstorableTextPipe },
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        exceptionFactory: validationException,
      }),
    },
  ],
})
export class AppModule {
  /**
   * Binds verified identity to the global guard. Importing AppModule without
   * this keeps every non-public route denied.
   */
  static withAccessBoundary(
    factory: (prisma: PrismaService) => AccessBoundaryDependencies,
  ): DynamicModule {
    return {
      module: AppModule,
      providers: [
        {
          provide: ACCESS_BOUNDARY,
          useFactory: factory,
          inject: [PrismaService],
        },
      ],
    };
  }
}
