import { Inject, Injectable } from "@nestjs/common";
import { Agent, globalAgent } from "node:https";

import { CLOCK, Clock } from "@sparcs-clubs/api/common/clock/clock";
import {
  RANDOM_GENERATOR,
  RandomGenerator,
} from "@sparcs-clubs/api/common/random/random-generator";
import { AppConfigService } from "@sparcs-clubs/api/config/app-config.service";

import { SSOUser } from "../dto/sparcs-sso.dto";
import { Client } from "../util/sparcs-sso";
import { SsoLoginDiagnostic } from "../util/sso-login-diagnostic";

@Injectable()
export class SsoClientService {
  private readonly client: Client;
  private readonly tokenInfoAgent?: Agent;

  constructor(
    appConfigService: AppConfigService,
    @Inject(CLOCK) clock: Clock,
    @Inject(RANDOM_GENERATOR) randomGenerator: RandomGenerator,
  ) {
    if (appConfigService.isProduction) {
      this.tokenInfoAgent = new Agent({
        ...globalAgent.options,
        // Allow time for a TCP retransmission before trying the next address.
        autoSelectFamilyAttemptTimeout: 2_000,
      });
    }
    this.client = new Client(
      appConfigService.ssoClientId,
      appConfigService.ssoSecretKey,
      clock,
      randomGenerator,
    );
  }

  getLoginParams(): { url: string; state: string } {
    return this.client.get_login_params();
  }

  getUserInfo(code: string, diagnostic?: SsoLoginDiagnostic): Promise<SSOUser> {
    return this.client.get_user_info(code, diagnostic, this.tokenInfoAgent);
  }
}
