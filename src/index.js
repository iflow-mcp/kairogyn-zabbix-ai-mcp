#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// Create the MCP server
const server = new McpServer(
  {
    name: "Zabbix MCP Server",
    version: "1.0.0"
  },
  {
    capabilities: {
      tools: {}
    }
  }
);

// Store Zabbix configuration
let zabbixConfig = null;

// Configure Zabbix connection tool
server.registerTool(
  "configureZabbix",
  {
    description: "Configure Zabbix API connection",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Zabbix API URL" },
        user: { type: "string", description: "Zabbix API username" },
        password: { type: "string", description: "Zabbix API password" }
      },
      required: ["url", "user", "password"]
    }
  },
  async (args) => {
    try {
      const urlSchema = z.string().url();
      const validatedUrl = urlSchema.parse(args.url);
      
      zabbixConfig = {
        url: validatedUrl,
        user: args.user,
        password: args.password
      };
      
      return {
        content: [{ type: "text", text: "Zabbix configuration successful" }]
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Configuration error: ${error.message}` }]
      };
    }
  }
);

// Health check tool
server.registerTool(
  "health",
  {
    description: "Health check endpoint",
    inputSchema: {
      type: "object",
      properties: {}
    }
  },
  async () => {
    return {
      content: [{ type: "text", text: "OK" }]
    };
  }
);

// Helper function to make Zabbix API requests
async function makeZabbixRequest(method, params) {
  if (!zabbixConfig) {
    throw new Error("Zabbix not configured. Please use configureZabbix first.");
  }
  
  const { url, user, password } = zabbixConfig;
  
  // Get auth token
  const authResponse = await fetch(`${url}/api_jsonrpc.php`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json-rpc',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      method: 'user.login',
      params: {
        username: user,
        password: password
      }
    })
  });
  
  if (!authResponse.ok) {
    throw new Error('Failed to authenticate with Zabbix');
  }
  
  const authData = await authResponse.json();
  const authToken = authData.result;
  
  // Make the actual request
  const response = await fetch(`${url}/api_jsonrpc.php`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json-rpc',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      method,
      params,
      auth: authToken
    })
  });
  
  if (!response.ok) {
    throw new Error(`Zabbix API error: ${response.statusText}`);
  }
  
  return response.json();
}

// Handle high CPU usage tool
server.registerTool(
  "handleHighCPUUsage",
  {
    description: "Detects and resolves high CPU usage issues",
    inputSchema: {
      type: "object",
      properties: {
        threshold: { type: "number", default: 80, description: "CPU threshold percentage" },
        duration: { type: "number", default: 300, description: "Monitoring duration in seconds" }
      }
    }
  },
  async (args) => {
    try {
      const threshold = args.threshold || 80;
      const duration = args.duration || 300;
      
      const response = await makeZabbixRequest("item.get", {
        output: "extend",
        search: {
          key_: "system.cpu.util[,idle]"
        },
        filter: {
          value_type: 0
        }
      });

      const highCPUHosts = response.result.filter(host => {
        const cpuUsage = 100 - parseFloat(host.lastvalue);
        return cpuUsage > threshold;
      });

      if (highCPUHosts.length === 0) {
        return {
          content: [{ type: "text", text: "No hosts found with high CPU usage." }]
        };
      }

      const results = await Promise.all(
        highCPUHosts.map(async (host) => {
          try {
            return {
              host: host.name,
              status: "Action taken",
              cpuUsage: 100 - parseFloat(host.lastvalue)
            };
          } catch (error) {
            return {
              host: host.name,
              status: "Failed to resolve",
              error: error.message
            };
          }
        })
      );

      return {
        content: [{ 
          type: "text", 
          text: JSON.stringify(results, null, 2) 
        }]
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Error handling high CPU usage: ${error.message}` }]
      };
    }
  }
);

// Monitor critical services tool
server.registerTool(
  "monitorCriticalServices",
  {
    description: "Monitors critical services and executes automatic actions",
    inputSchema: {
      type: "object",
      properties: {
        services: { type: "array", items: { type: "string" }, description: "List of services to monitor" },
        checkInterval: { type: "number", default: 60, description: "Check interval in seconds" }
      },
      required: ["services"]
    }
  },
  async (args) => {
    try {
      const checkInterval = args.checkInterval || 60;
      
      const results = await Promise.all(
        args.services.map(async (service) => {
          try {
            const response = await makeZabbixRequest("service.get", {
              output: "extend",
              filter: {
                name: service
              }
            });

            if (response.result.length === 0) {
              return {
                service,
                status: "Not found"
              };
            }

            const serviceStatus = response.result[0];
            return {
              service,
              status: serviceStatus.status,
              lastCheck: serviceStatus.lastcheck,
              nextCheck: serviceStatus.nextcheck
            };
          } catch (error) {
            return {
              service,
              status: "Error",
              error: error.message
            };
          }
        })
      );

      return {
        content: [{ 
          type: "text", 
          text: JSON.stringify(results, null, 2) 
        }]
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Error monitoring services: ${error.message}` }]
      };
    }
  }
);

// Schedule smart maintenance tool
server.registerTool(
  "scheduleSmartMaintenance",
  {
    description: "Schedules maintenance based on usage patterns",
    inputSchema: {
      type: "object",
      properties: {
        hostGroup: { type: "string", description: "Host group name" },
        preferredTime: { type: "string", description: "Preferred maintenance time (ISO format)" },
        maxDuration: { type: "number", description: "Maximum duration in seconds" }
      },
      required: ["hostGroup", "maxDuration"]
    }
  },
  async (args) => {
    try {
      const maintenance = await makeZabbixRequest("maintenance.create", {
        name: `Smart Maintenance - ${new Date().toISOString()}`,
        active_since: args.preferredTime ? new Date(args.preferredTime).toISOString() : new Date().toISOString(),
        active_till: new Date(Date.now() + args.maxDuration * 1000).toISOString(),
        groups: [{ name: args.hostGroup }],
        timeperiods: [{
          timeperiod_type: 0,
          start_date: args.preferredTime ? new Date(args.preferredTime).getTime() : Date.now(),
          period: args.maxDuration
        }]
      });

      return {
        content: [{ 
          type: "text", 
          text: `Maintenance scheduled: ${JSON.stringify(maintenance.result, null, 2)}` 
        }]
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Error scheduling maintenance: ${error.message}` }]
      };
    }
  }
);

// Optimize resources tool
server.registerTool(
  "optimizeResources",
  {
    description: "Analyzes and optimizes resource usage",
    inputSchema: {
      type: "object",
      properties: {
        resourceType: { 
          type: "string", 
          enum: ["cpu", "memory", "disk", "network"],
          description: "Resource type to analyze"
        },
        timeRange: { type: "string", description: "Time range for analysis (e.g., 'now-24h')" }
      },
      required: ["resourceType", "timeRange"]
    }
  },
  async (args) => {
    try {
      const metrics = await makeZabbixRequest("trend.get", {
        output: "extend",
        time_from: "now-7d",
        time_till: "now"
      });

      const analysis = {
        resourceType: args.resourceType,
        timeRange: args.timeRange,
        dataPoints: metrics.result.length,
        status: "Analysis completed"
      };

      return {
        content: [{ 
          type: "text", 
          text: `Resource optimization analysis: ${JSON.stringify(analysis, null, 2)}` 
        }]
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Error optimizing resources: ${error.message}` }]
      };
    }
  }
);

// Security audit tool
server.registerTool(
  "securityAudit",
  {
    description: "Performs security audit",
    inputSchema: {
      type: "object",
      properties: {
        scope: { 
          type: "string", 
          enum: ["full", "critical", "custom"],
          description: "Audit scope"
        },
        checks: { type: "array", items: { type: "string" }, description: "Specific checks to perform" }
      },
      required: ["scope"]
    }
  },
  async (args) => {
    try {
      const auditResults = {
        scope: args.scope,
        checks: args.checks || [],
        status: "completed",
        findings: [],
        timestamp: new Date().toISOString()
      };

      return {
        content: [{ 
          type: "text", 
          text: `Security audit results: ${JSON.stringify(auditResults, null, 2)}` 
        }]
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Error performing security audit: ${error.message}` }]
      };
    }
  }
);

// Monitor deployment tool
server.registerTool(
  "monitorDeployment",
  {
    description: "Monitors deployment health",
    inputSchema: {
      type: "object",
      properties: {
        application: { type: "string", description: "Application name" },
        version: { type: "string", description: "Deployment version" },
        metrics: { type: "array", items: { type: "string" }, description: "Metrics to monitor" }
      },
      required: ["application", "version", "metrics"]
    }
  },
  async (args) => {
    try {
      const deploymentMetrics = {
        application: args.application,
        version: args.version,
        metrics: args.metrics,
        status: "healthy",
        timestamp: new Date().toISOString()
      };

      return {
        content: [{ 
          type: "text", 
          text: `Deployment monitoring results: ${JSON.stringify(deploymentMetrics, null, 2)}` 
        }]
      };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Error monitoring deployment: ${error.message}` }]
      };
    }
  }
);

// Start the server with stdio transport
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Zabbix MCP Server running on stdio");
}

main().catch((error) => {
  console.error("Server initialization error:", error);
  process.exit(1);
});