# Production setup walkthrough

[![Cartwheel production signup](media/signup.jpg)](media/production-setup.mp4)

**[Watch the recorded click-through](media/production-setup.mp4)**

This recording uses the actual production website. It shows the homepage, plan selection, signup form, creative-workflow choices, Blender destination, and the production API-key page. Account and key details are redacted.

The video is an edited walkthrough captured during real browser interactions. It previews signup and then uses an existing account to demonstrate API-key navigation. It does **not** claim to create a new account, start a subscription, or create a key. Password entry, email verification, and checkout are not recorded.

## Create your account

If you already have a workspace, skip to [Get a project API key](#get-a-project-api-key). Every current Cartwheel plan includes API access.

1. Open [Cartwheel pricing](https://getcartwheel.com/pricing). To try the API without a subscription, select **Set up Pay As You Go**. The recording shows Individual Pro, another option on the pricing page.
2. Create your account, complete the onboarding questions for your workflow, and follow any verification prompts.
3. Add a payment method to finish Pay As You Go setup. You can use all apps and models at $0.15 per credit, up to 100 credits ($15) over the lifetime of the workspace.

When you're ready to subscribe, return to [pricing](https://getcartwheel.com/pricing) as a workspace administrator and choose **Upgrade** on Individual Standard or Individual Pro. Review the discount before confirming. Pay As You Go usage you've already paid for reduces the first subscription payment by up to $15. The subscription starts immediately.

## Get a project API key

Open the [production dashboard](https://app.getcartwheel.com/) and select **API keys** in the sidebar.

![Production API key navigation, with details redacted](media/api-keys.jpg)

Use **Create new key** when available, or **Reveal key** for an existing key you are authorized to use. Copy the secret value. Your project ID, a key's display name, and the API Gateway key ID are not API credentials.

If the page says key management is only available to workspace admins, ask a workspace administrator to provision the key.

## Install and connect the MCP server

```sh
git clone https://github.com/Cartwhl/cartwheel-mcp.git
cd cartwheel-mcp
npm ci
```

For a client using JSON MCP configuration, configure:

```json
{
  "mcpServers": {
    "cartwheel": {
      "command": "node",
      "args": ["/absolute/path/to/cartwheel-mcp/src/index.mjs"],
      "env": {
        "CARTWHEEL_API_KEY": "YOUR_PRODUCTION_PROJECT_KEY"
      }
    }
  }
}
```

For Codex, use the TOML example in the [main setup instructions](../README.md#3-connect-your-assistant).

Keep your real key in the client's secret/environment settings. Do not put it in a public repository or recording.

Reconnect the client, then ask it to **list your Cartwheel characters**. That is a read-only connection check. Once it works, generate a motion, poll its batch status, and download the result.

## Render in Blender

The [Blender examples](../examples/blender/README.md) include the scene code and generated motion files used by the gallery. They show how motion data becomes a complete scene with art direction, cameras, lights, props, and a finished render.
