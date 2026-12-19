import { describe, expect, it } from "vitest";
import { createMeshyTextTo3D, getMeshyTask } from "./meshy.js";
describe("Meshy 3D adapter",()=>{
 it("creates a text-to-3D preview task",async()=>{let sent;const task=await createMeshyTextTo3D({token:"test",prompt:"A detailed low-poly coffee machine",fetchImpl:async(url,options)=>{sent={url,body:JSON.parse(options.body)};return new Response(JSON.stringify({result:"task-12345678"}),{status:200})}});expect(sent.url).toContain("/text-to-3d");expect(sent.body.mode).toBe("preview");expect(task.id).toBe("task-12345678")});
 it("returns model links for a completed task",async()=>{const task=await getMeshyTask({token:"test",id:"task-12345678",fetchImpl:async()=>new Response(JSON.stringify({id:"task-12345678",status:"SUCCEEDED",progress:100,model_urls:{glb:"https://assets.meshy.ai/model.glb"}}),{status:200})});expect(task.status).toBe("SUCCEEDED");expect(task.model_urls.glb).toContain("assets.meshy.ai")});
 it("rejects invalid task identifiers",async()=>{await expect(getMeshyTask({token:"test",id:"../../secret"})).rejects.toThrow("ID Meshy inválido")});
});
