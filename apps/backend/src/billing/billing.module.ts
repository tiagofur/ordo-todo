import { Module } from '@nestjs/common';
import { AIModule } from '../ai/ai.module';
import { BillingConfig } from './billing.config';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { PlanLimitsService } from './plan-limits.service';
import { PlanLifecycleService } from './plan-lifecycle.service';
import { BillingWebhookService } from './billing-webhook.service';
import { StripeService } from './stripe.service';

@Module({
  imports: [AIModule],
  controllers: [BillingController],
  providers: [
    BillingConfig,
    StripeService,
    BillingService,
    BillingWebhookService,
    PlanLimitsService,
    PlanLifecycleService,
  ],
  exports: [
    BillingService,
    PlanLimitsService,
    PlanLifecycleService,
    StripeService,
  ],
})
export class BillingModule {}
