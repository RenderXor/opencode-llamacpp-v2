// Only for offline contract tests. Never imported by the actual plugin.
export const Plugin = { define(value) { return value; } };
export const Provider = { ID: { make: value => value }, Info: { empty: id => ({id,name:id,activation:'auto',package:''}) } };
export const Model = { ID: { make: value => value }, VariantID: { make: value => value }, Info: { default: (providerID,id) => ({id,modelID:id,providerID,name:id,capabilities:{tools:true,input:['text','image'],output:['text']},variants:[],time:{released:0},cost:[],status:'active',enabled:true,limit:{context:200000,output:32000}}) } };
export const Integration = { ID: { make: value => value } };
