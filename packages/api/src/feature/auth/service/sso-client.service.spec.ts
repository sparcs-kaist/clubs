import axios from "axios";
import { Agent, globalAgent } from "node:https";

import { SystemClock } from "@sparcs-clubs/api/common/clock/system-clock";
import { SystemRandomGenerator } from "@sparcs-clubs/api/common/random/system-random-generator";
import { AppConfigService } from "@sparcs-clubs/api/config/app-config.service";

import { SsoClientService } from "./sso-client.service";

describe("SSO token exchange", () => {
  function createService(isProduction: boolean) {
    const config = {
      isProduction,
      ssoClientId: "fixture-client",
      ssoSecretKey: "fixture-secret",
    } as AppConfigService;
    return new SsoClientService(
      config,
      new SystemClock(),
      new SystemRandomGenerator(),
    );
  }

  afterEach(() => jest.restoreAllMocks());

  it("reuses a dedicated agent with a 2s address attempt timeout in production", async () => {
    const post = jest
      .spyOn(axios, "post")
      .mockResolvedValue({ status: 200, data: {} });
    const service = createService(true);

    await service.getUserInfo("first-code");
    await service.getUserInfo("second-code");

    expect(post).toHaveBeenCalledTimes(2);
    const options = post.mock.calls[0][2];
    expect(options.timeout).toBe(60_000);
    expect(options.httpsAgent).toBeInstanceOf(Agent);
    expect(options.httpsAgent).not.toBe(globalAgent);
    expect(options.httpsAgent.options).toMatchObject({
      autoSelectFamilyAttemptTimeout: 2_000,
      keepAlive: globalAgent.options.keepAlive,
    });
    expect(post.mock.calls[1][2].httpsAgent).toBe(options.httpsAgent);
  });

  it("uses the default transport outside production", async () => {
    const post = jest
      .spyOn(axios, "post")
      .mockResolvedValue({ status: 200, data: {} });
    await createService(false).getUserInfo("test-code");
    expect(post.mock.calls[0][2].httpsAgent).toBeUndefined();
  });
});
